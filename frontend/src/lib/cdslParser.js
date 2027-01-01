/**
 * Client-side CDSL Consolidated Account Statement (CAS) PDF parser.
 * Uses pdfjs-dist in the browser (100% local, zero server upload).
 *
 * Extracts:
 *  - Investor metadata, statement period, CAS ID, summary totals
 *  - 12-month Consolidated Portfolio Valuation trend
 *  - CDSL Demat account details, holdings, and transactions
 *  - MF Folio account metadata (AMC, Scheme, ISIN, Folio, Nominee, KYC, RTA)
 *  - Monthly MF Transactions (SIPs, Purchases, Redemptions, Stamp Duty, STT)
 *  - MF Holdings as on statement date (Units, NAV, Invested, Valuation, P&L)
 *  - Matching against the dashboard's AMFI funds.json catalog
 */

import * as pdfjsLib from "pdfjs-dist";
import { catalogMatchScore } from "./fundLogic";

// Configure Vite-friendly worker URL when running in browser
if (typeof window !== "undefined" && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url
  ).toString();
}

export function parseIndianNumber(str) {
  if (str === null || str === undefined) return null;
  const cleaned = String(str)
    .replace(/[₹`,\s]/g, "")
    .replace(/--/g, "")
    .trim();
  if (!cleaned || cleaned === "N.A" || cleaned === "NA" || cleaned === "-") return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Groups pdfjs text items on a page into visual lines sorted top-to-bottom.
 */
export function extractPageLines(items, yTolerance = 3.5) {
  const cleanItems = items
    .filter((it) => it.str && it.str.trim().length > 0)
    .map((it) => ({
      str: it.str.trim(),
      x: it.transform[4],
      y: it.transform[5],
      w: it.width || 0,
    }))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const lines = [];
  for (const item of cleanItems) {
    let target = null;
    for (const line of lines) {
      if (Math.abs(line.y - item.y) <= yTolerance) {
        target = line;
        break;
      }
    }
    if (!target) {
      target = { y: item.y, items: [] };
      lines.push(target);
    }
    target.items.push(item);
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = line.items.map((i) => i.str).join(" ");
  }

  lines.sort((a, b) => b.y - a.y);
  return lines;
}

function parseSummaryAndMeta(pagesLines) {
  const meta = {
    investorName: "",
    pan: "",
    casId: "",
    periodFrom: "",
    periodTo: "",
    asOnDate: "",
    totalValue: 0,
    mfFoliosValue: 0,
    dematValue: 0,
    nsdlValue: 0,
    folioCount: 0,
    dematIsinCount: 0,
  };

  const p1Text = (pagesLines[0] || []).map((l) => l.text).join("\n");
  const p2Text = (pagesLines[1] || []).map((l) => l.text).join("\n");
  const combined = `${p1Text}\n${p2Text}`;

  const casIdMatch = combined.match(/CAS\s*ID\s*:\s*([A-Z0-9]+)/i);
  if (casIdMatch) meta.casId = casIdMatch[1].trim();

  const periodMatch =
    combined.match(/period\s+from\s+(\d{2}-[A-Za-z]{3}-\d{4})\s+to\s+(\d{2}-[A-Za-z]{3}-\d{4})/i) ||
    combined.match(/PERIOD\s+FROM\s+(\d{2}-\d{2}-\d{4})\s+TO\s+(\d{2}-\d{2}-\d{4})/i);
  if (periodMatch) {
    meta.periodFrom = periodMatch[1];
    meta.periodTo = periodMatch[2];
    meta.asOnDate = periodMatch[2];
  }

  const panMatch = combined.match(/(?:^|\n)([A-Z][A-Z\s.]{2,50}?)\s*\(\s*PAN\s*:\s*([A-Z0-9]{10})\s*\)/);
  if (panMatch) {
    meta.investorName = panMatch[1].replace(/\s+/g, " ").trim();
    meta.pan = panMatch[2].toUpperCase();
  } else {
    const panOnly = combined.match(/PAN\s*:\s*([A-Z0-9]{10})/i);
    if (panOnly) meta.pan = panOnly[1].toUpperCase();
  }

  // Parse summary values from page 1 / 2
  for (const line of [...(pagesLines[0] || []), ...(pagesLines[1] || [])]) {
    const t = line.text;
    if (/Total Portfolio Value/i.test(t) || /^Grand Total\b/i.test(t)) {
      const nums = t.match(/[\d,]+\.\d{2}/g);
      if (nums && nums.length) {
        meta.totalValue = parseIndianNumber(nums[nums.length - 1]) || meta.totalValue;
      }
    } else if (/Mutual Fund Folios/i.test(t)) {
      const nums = t.match(/[\d,]+\.\d{2}/g);
      if (nums && nums.length) {
        meta.mfFoliosValue = parseIndianNumber(nums[nums.length - 1]) || meta.mfFoliosValue;
      }
      const fCount = t.match(/(\d+)\s+Folios/i);
      if (fCount) meta.folioCount = Number(fCount[1]);
    } else if (/CDSL Demat Account/i.test(t)) {
      const nums = t.match(/[\d,]+\.\d{2}/g);
      if (nums && nums.length) {
        meta.dematValue = parseIndianNumber(nums[nums.length - 1]) || meta.dematValue;
      }
      const isinCount = t.match(/CDSL Demat Account\s+(\d+)\s+[\d,]+\.\d{2}/i);
      if (isinCount) meta.dematIsinCount = Number(isinCount[1]);
    }
  }

  return meta;
}

function parseMonthlyValuation(pagesLines) {
  const trend = [];
  const monthRowRegex =
    /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+([\d,]+\.\d{2})(?:\s+(-?[\d,]+\.\d{2})\s+(-?\d+\.\d{2}))?$/i;

  for (const lines of pagesLines) {
    const pageText = lines.map((l) => l.text).join(" ");
    if (!/Consolidated Portfolio Valuation for Year/i.test(pageText)) continue;

    for (const line of lines) {
      const m = line.text.match(monthRowRegex);
      if (m) {
        trend.push({
          month: `${m[1]} ${m[2]}`,
          valuation: parseIndianNumber(m[3]) ?? 0,
          changeAmount: m[4] ? parseIndianNumber(m[4]) : null,
          changePct: m[5] ? parseIndianNumber(m[5]) : null,
        });
      }
    }
    if (trend.length > 0) break;
  }

  return trend;
}

function parseAccountDetails(pagesLines) {
  const dematAccounts = [];
  const folioDetails = [];

  // Flatten lines from pages containing "Account Details" or "AMC Name :"
  let inDemat = false;
  let currentDemat = null;
  let currentFolio = null;

  for (const lines of pagesLines) {
    const pageText = lines.map((l) => l.text).join("\n");
    const isAccountPage =
      /CDSL Demat Accounts/i.test(pageText) || /AMC Name\s*:/i.test(pageText);
    if (!isAccountPage) continue;

    for (const line of lines) {
      const t = line.text;

      if (/^CDSL Demat Accounts$/i.test(t)) {
        inDemat = true;
        currentDemat = {
          dpName: "",
          dpId: "",
          clientId: "",
          status: "",
          nominee: "",
          bsda: "",
          frozenStatus: "",
        };
        dematAccounts.push(currentDemat);
        continue;
      }

      if (/^MF Folios$/i.test(t) || /^AMC Name\s*:/i.test(t)) {
        inDemat = false;
      }

      if (inDemat && currentDemat) {
        const dpMatch = t.match(/DP Name\s*:\s*(.+?)\s+DP ID\s*:\s*(\d+)\s+CLIENT ID\s*:\s*(\d+)/i);
        if (dpMatch) {
          currentDemat.dpName = dpMatch[1].trim();
          currentDemat.dpId = dpMatch[2].trim();
          currentDemat.clientId = dpMatch[3].trim();
        }
        const nomMatch = t.match(/Nominee\s*:\s*([A-Za-z\s]+?)(?:\s+RGESS|$)/i);
        if (nomMatch) currentDemat.nominee = nomMatch[1].trim();
        const bsdaMatch = t.match(/BSDA\s*:\s*(\w+)/i);
        if (bsdaMatch) currentDemat.bsda = bsdaMatch[1].trim();
        const statMatch = t.match(/Account Status\s*:\s*(\w+)/i);
        if (statMatch) currentDemat.status = statMatch[1].trim();
        const frozMatch = t.match(/Frozen Status\s*:\s*([A-Za-z\s]+)$/i);
        if (frozMatch) currentDemat.frozenStatus = frozMatch[1].trim();
        continue;
      }

      const amcMatch = t.match(/^AMC Name\s*:\s*(.+)$/i);
      if (amcMatch) {
        currentFolio = {
          amcName: amcMatch[1].replace(/\)+$/, "").trim(),
          schemeName: "",
          schemeCode: "",
          folioNo: "",
          modeOfHolding: "",
          kycStatus: "",
          nominee: "",
          isin: "",
          rta: "",
        };
        folioDetails.push(currentFolio);
        continue;
      }

      if (!currentFolio) continue;

      if (/^Scheme Name\s*:/i.test(t)) {
        const scMatch = t.match(/^Scheme Name\s*:\s*(.+?)(?:\s+Scheme Code\s*:\s*(\S+))?$/i);
        if (scMatch) {
          currentFolio.schemeName = scMatch[1].trim();
          if (scMatch[2]) currentFolio.schemeCode = scMatch[2].trim();
        }
      } else if (
        currentFolio.schemeName &&
        !currentFolio.folioNo &&
        !/^Folio No\s*:/i.test(t) &&
        !/^Page \d+ of \d+/i.test(t) &&
        !/^CONSOLIDATED ACCOUNT/i.test(t) &&
        !/Central Depository/i.test(t)
      ) {
        // Wrapped continuation line of scheme name (and possibly Scheme Code)
        const scCont = t.match(/^(.+?)\s+Scheme Code\s*:\s*(\S+)$/i);
        if (scCont) {
          currentFolio.schemeName = `${currentFolio.schemeName} ${scCont[1].trim()}`.trim();
          currentFolio.schemeCode = scCont[2].trim();
        } else {
          currentFolio.schemeName = `${currentFolio.schemeName} ${t}`.trim();
        }
      } else if (/^Folio No\s*:/i.test(t)) {
        const fMatch = t.match(/Folio No\s*:\s*(\S+)/i);
        if (fMatch) currentFolio.folioNo = fMatch[1].trim();
        const mhMatch = t.match(/Mode of Holding\s*:\s*([A-Za-z]+)/i);
        if (mhMatch) currentFolio.modeOfHolding = mhMatch[1].trim();
      } else if (/KYC of Investor/i.test(t)) {
        const kycMatch = t.match(/KYC of Investor\/s\s*:\s*([A-Za-z\s]+?)(?:\s+Mobile|$)/i);
        if (kycMatch) currentFolio.kycStatus = kycMatch[1].trim();
        const nomMatch = t.match(/Nominee\s*:\s*([A-Za-z\s]+)$/i);
        if (nomMatch) currentFolio.nominee = nomMatch[1].trim();
      } else if (/^ISIN\s*:/i.test(t)) {
        const isinMatch = t.match(/ISIN\s*:\s*(IN[A-Z0-9]{10})/i);
        if (isinMatch) currentFolio.isin = isinMatch[1].toUpperCase();
        const rtaMatch = t.match(/RTA\s*:\s*([A-Z]+)/i);
        if (rtaMatch) currentFolio.rta = rtaMatch[1].trim();
      }
    }
  }

  return { dematAccounts, folioDetails };
}

function parseDematSection(pagesLines) {
  const dematHoldings = [];
  const dematTransactions = [];

  for (const lines of pagesLines) {
    const pageText = lines.map((l) => l.text).join("\n");
    if (!/DEMAT ACCOUNTS HELD WITH CDSL/i.test(pageText)) continue;

    let mode = null;
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].text;
      if (/STATEMENT OF TRANSACTIONS/i.test(t)) {
        mode = "tx";
        continue;
      }
      if (/HOLDING STATEMENT AS ON/i.test(t)) {
        mode = "holding";
        continue;
      }
      if (/Portfolio Value/i.test(t)) {
        mode = null;
        continue;
      }

      const isinMatch = t.match(/\b(IN[EF][A-Z0-9]{9})\b/);
      if (!isinMatch) continue;
      const isin = isinMatch[1];

      if (mode === "holding") {
        // Gather security name parts within ±11pt of this ISIN row (x between 95 and 250)
        const rowY = lines[i].y;
        const nameParts = [];
        for (const l of lines) {
          if (Math.abs(l.y - rowY) > 11) continue;
          if (/HOLDING STATEMENT|Portfolio Value|ISIN\s+Security/i.test(l.text)) continue;
          for (const it of l.items) {
            if (it.x >= 95 && it.x < 250) {
              nameParts.push(it.str);
            }
          }
        }
        // Extract trailing numbers on the anchor line (x >= 250)
        const rightNums = lines[i].items
          .filter((it) => it.x >= 250)
          .map((it) => ({ x: it.x, val: parseIndianNumber(it.str) }))
          .filter((n) => n.val !== null);

        const marketPrice =
          rightNums.find((n) => n.x >= 475 && n.x < 535)?.val ??
          (rightNums.length >= 2 ? rightNums[rightNums.length - 2].val : 0);
        const value =
          rightNums.find((n) => n.x >= 535)?.val ??
          (rightNums.length >= 1 ? rightNums[rightNums.length - 1].val : 0);
        const currentBal =
          rightNums.find((n) => n.x >= 250 && n.x < 310)?.val ?? 0;

        dematHoldings.push({
          isin,
          security: nameParts.join(" ").replace(/\s+/g, " ").trim() || isin,
          units: currentBal || 0,
          marketPrice: marketPrice || 0,
          value: value || 0,
        });
      } else if (mode === "tx") {
        const rowY = lines[i].y;
        const secParts = [];
        for (const l of lines) {
          if (Math.abs(l.y - rowY) > 11) continue;
          if (/STATEMENT OF TRANSACTIONS|ISIN\s+Security/i.test(l.text)) continue;
          for (const it of l.items) {
            if (it.x >= 95 && it.x < 215) secParts.push(it.str);
          }
        }
        const dateMatch = t.match(/\b(\d{2}-\d{2}-\d{4})\b/);
        const nums = lines[i].items
          .filter((it) => it.x >= 360)
          .map((it) => parseIndianNumber(it.str))
          .filter((n) => n !== null);
        dematTransactions.push({
          isin,
          security: secParts.join(" ").replace(/\s+/g, " ").trim() || isin,
          date: dateMatch ? dateMatch[1] : "",
          openingBal: nums[0] ?? null,
          quantity: nums[1] ?? null,
          closingBal: nums[2] ?? null,
        });
      }
    }
  }

  return { dematHoldings, dematTransactions };
}

function parseMfTransactions(pagesLines, folioDetails = []) {
  const transactions = [];
  const amcByIsin = new Map();
  for (const f of folioDetails) {
    if (f.isin && f.amcName && !amcByIsin.has(f.isin)) {
      amcByIsin.set(f.isin, f.amcName);
    }
  }
  let inTxSection = false;
  let currentScheme = "";
  let currentIsin = "";
  let currentAmc = "";

  for (const lines of pagesLines) {
    const pageText = lines.map((l) => l.text).join("\n");
    if (/MUTUAL FUND UNITS HELD AS ON/i.test(pageText)) {
      inTxSection = false;
      continue;
    }
    if (/MUTUAL FUND UNITS HELD WITH MF\/RTA/i.test(pageText)) {
      inTxSection = true;
    }
    if (!inTxSection) continue;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const t = line.text;

      // Detect AMC header (exclude CDSL page headers like "FORM AND INVESTMENTS IN MUTUAL FUNDS")
      if (
        /(Mutual Fund|Asset Management)/i.test(t) &&
        !/ISIN|Scheme|Direct|Growth|Plan|FORM AND INVESTMENTS|CONSOLIDATED ACCOUNT|MUTUAL FUND UNITS|STATEMENT OF TRANSACTIONS|Central Depository/i.test(t) &&
        t.length < 70
      ) {
        currentAmc = t.replace(/\)+$/, "").trim();
        continue;
      }

      // Detect Scheme header: e.g. "HDDGR - HDFC Defence Fund Direct Growth"
      if (/^[A-Z0-9]{3,8}\s*-\s+.+/.test(t) && !/^\d{2}-\d{2}-\d{4}/.test(t)) {
        currentScheme = t.trim();
        continue;
      }

      // Detect ISIN line
      const isinMatch = t.match(/^ISIN\s*:\s*(IN[A-Z0-9]{10})/i);
      if (isinMatch) {
        currentIsin = isinMatch[1].toUpperCase();
        continue;
      }

      // Detect Transaction row starting with DD-MM-YYYY
      const dateMatch = t.match(/^(\d{2}-\d{2}-\d{4})\b/);
      if (dateMatch) {
        const date = dateMatch[1];
        const anchorY = line.y;

        // Gather wrapped description lines above and below this date row (x in 70..200)
        // Bounded by Opening/Closing Balance, STT/Total Tax, or previous/next date rows
        const descParts = [];
        // Check up to 2 lines above for wrapped description
        const aboveLines = [];
        for (let k = i - 1; k >= Math.max(0, i - 2); k--) {
          const pt = lines[k].text;
          if (
            anchorY - lines[k].y < -22 ||
            lines[k].y - anchorY > 22 ||
            /^\d{2}-\d{2}-\d{4}\b|^Opening Balance|^Closing Balance|^STT\b|^Total Tax\b|^Date\s+Transaction|^ISIN\s*:/i.test(pt)
          ) {
            break;
          }
          if (lines[k].items.every((it) => it.x >= 70 && it.x < 205)) {
            aboveLines.unshift(lines[k].text);
          } else {
            break;
          }
        }
        descParts.push(...aboveLines);

        // Same-line description (x between 70 and 205, or trailing text on date item like "26-10-2026 Redemption 35420824")
        for (const it of line.items) {
          if (it.x < 70) {
            const afterDate = it.str.replace(/^\d{2}-\d{2}-\d{4}\s*/, "").trim();
            if (afterDate) descParts.push(afterDate);
          } else if (it.x >= 70 && it.x < 205) {
            descParts.push(it.str);
          }
        }

        // Check up to 2 lines below for wrapped description
        let j = i + 1;
        while (j < lines.length && j <= i + 2) {
          const nt = lines[j].text;
          if (
            anchorY - lines[j].y > 22 ||
            /^\d{2}-\d{2}-\d{4}\b|^Closing Balance|^Opening Balance|^STT\b|^Total Tax\b|^Page \d+ of \d+|^ISIN\s*:/i.test(nt)
          ) {
            break;
          }
          if (lines[j].items.every((it) => it.x >= 70 && it.x < 205)) {
            descParts.push(nt);
            j++;
          } else {
            break;
          }
        }

        // Extract numeric columns strictly by x-coordinate bands on the anchor line
        let amount = null;
        let nav = null;
        let units = null;
        let stampDuty = 0;

        for (const it of line.items) {
          if (it.x >= 200 && it.x < 268 && amount === null) {
            amount = parseIndianNumber(it.str);
          } else if (it.x >= 268 && it.x < 330 && nav === null) {
            nav = parseIndianNumber(it.str);
          } else if (it.x >= 385 && it.x < 460 && units === null) {
            units = parseIndianNumber(it.str);
          } else if (it.x >= 460 && it.x < 512) {
            stampDuty = parseIndianNumber(it.str) ?? 0;
          }
        }

        const description = descParts.join(" ").replace(/\s+/g, " ").trim();
        const isRedemption =
          /redemption|switch\s*out/i.test(description) || (amount !== null && amount < 0);
        const isSip = /sip|systematic/i.test(description);
        const type = isRedemption ? "Redemption" : isSip ? "SIP" : "Purchase";

        // Check if followed by STT line
        let stt = 0;
        if (j < lines.length && /^STT\b/i.test(lines[j].text)) {
          const sttMatch = lines[j].text.match(/([\d.]+)/);
          if (sttMatch) stt = parseIndianNumber(sttMatch[1]) ?? 0;
        }

        if (amount !== null) {
          transactions.push({
            date,
            amc: amcByIsin.get(currentIsin) || currentAmc,
            scheme: currentScheme,
            isin: currentIsin,
            type,
            description,
            amount,
            nav,
            units,
            stampDuty,
            stt,
          });
        }
      }
    }
  }

  return transactions;
}

function parseMfHoldings(pagesLines, folioDetails) {
  const holdings = [];
  let inHoldingsSection = false;

  // Lookup maps from Account Details for exact clean names, AMC, RTA, Nominee
  const byIsinFolio = new Map();
  const byIsin = new Map();
  for (const f of folioDetails) {
    if (f.isin && f.folioNo) {
      byIsinFolio.set(`${f.isin}|${f.folioNo}`, f);
    }
    if (f.isin && !byIsin.has(f.isin)) {
      byIsin.set(f.isin, f);
    }
  }

  for (const lines of pagesLines) {
    const pageText = lines.map((l) => l.text).join("\n");
    const holdingsHeader = lines.find((line) => /MUTUAL FUND UNITS HELD AS ON/i.test(line.text));
    if (holdingsHeader) {
      inHoldingsSection = true;
    }
    if (
      /MUTUAL FUND UNITS HELD WITH MF\/RTA|STATEMENT OF TRANSACTIONS/i.test(pageText) &&
      !holdingsHeader
    ) {
      inHoldingsSection = false;
      continue;
    }
    if (/Load Structures/i.test(pageText) && !inHoldingsSection) continue;
    if (!inHoldingsSection) continue;

    // Holdings pages can still carry leftover transaction rows above the table.
    // Only read rows at or below the holdings header on that page.
    const holdingsTopY = holdingsHeader ? holdingsHeader.y : Number.POSITIVE_INFINITY;

    // On a holdings page, find every anchor row that has numeric columns at x >= 240
    // (Closing Bal, NAV, Invested, Valuation, P/L, P/L%)
    const anchorRows = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      if (line.y > holdingsTopY) continue;
      if (/^Grand Total/i.test(line.text) || /^Load Structures/i.test(line.text)) {
        if (/^Load Structures/i.test(line.text)) {
          inHoldingsSection = false;
          break;
        }
        continue;
      }
      if (looksLikeTransactionLabel(line.text)) {
        continue;
      }

      // Check if this line has the 6 right-hand numeric values (x >= 235)
      const rightItems = line.items.filter((it) => it.x >= 235);
      if (rightItems.length >= 5) {
        const nums = rightItems.map((it) => parseIndianNumber(it.str));
        if (nums.filter((n) => n !== null).length >= 5) {
          // Verify it's not a header row
          if (!/Units|NAV|Valuation|Profit/i.test(line.text)) {
            anchorRows.push({ idx, line, y: line.y, rightItems });
          }
        }
      }
    }

    for (let a = 0; a < anchorRows.length; a++) {
      const anchor = anchorRows[a];
      const prevY = a > 0 ? anchorRows[a - 1].y : anchor.y + 40;
      const nextY = a < anchorRows.length - 1 ? anchorRows[a + 1].y : anchor.y - 36;
      const upperBound = (anchor.y + prevY) / 2;
      const lowerBound = (anchor.y + nextY) / 2;

      // Gather left-column items (Scheme Name, ISIN, Folio) belonging to this row's Y band
      const schemeParts = [];
      const isinParts = [];
      let folioNo = "";

      for (const l of lines) {
        if (l.y > holdingsTopY) continue;
        if (l.y > upperBound || l.y <= lowerBound) continue;
        if (/Scheme Name|ISIN|Folio No|Grand Total|Load Structures|MUTUAL FUND UNITS/i.test(l.text)) {
          continue;
        }
        for (const it of l.items) {
          if (it.x < 108) {
            schemeParts.push(it.str);
          } else if (it.x >= 108 && it.x < 168) {
            // Could be "INF846K01EW2 91064667604/0" combined in one item
            const parts = it.str.split(/\s+/);
            if (parts.length >= 2 && /^IN[A-Z0-9]{10}$/i.test(parts[0])) {
              isinParts.push(parts[0]);
              folioNo = parts.slice(1).join("");
            } else {
              isinParts.push(it.str);
            }
          } else if (it.x >= 168 && it.x < 238) {
            if (!folioNo) folioNo = it.str.trim();
          }
        }
      }

      const rawIsin = isinParts.join("").replace(/[^A-Z0-9]/gi, "").toUpperCase();
      const isinMatch = rawIsin.match(/IN[A-Z0-9]{10}/);
      const isin = isinMatch ? isinMatch[0] : rawIsin;
      if (!/^IN[A-Z0-9]{10}$/.test(isin)) continue;

      // Parse the 6 numeric columns from rightItems
      const nums = anchor.rightItems
        .map((it) => parseIndianNumber(it.str))
        .filter((n) => n !== null);

      if (nums.length < 6) continue;
      const [units, nav, invested, valuation, pnl, pnlPct] = nums.slice(-6);

      const detail = byIsinFolio.get(`${isin}|${folioNo}`) || byIsin.get(isin) || null;
      const rawScheme = schemeParts.join(" ").replace(/\s+/g, " ").trim();
      if (looksLikeTransactionLabel(rawScheme)) {
        continue;
      }

      // Extract scheme code prefix like "HDDGR - "
      const codePrefix = rawScheme.match(/^([A-Z0-9]{3,8})\s*-\s*(.+)$/);
      const schemeCode = detail?.schemeCode || (codePrefix ? codePrefix[1] : "");
      const cleanSchemeName = String(
        detail?.schemeName || (codePrefix ? codePrefix[2].trim() : rawScheme)
      )
        .replace(/\s*Scheme Code\s*:\s*\S+/gi, " ")
        .replace(/\s+/g, " ")
        .trim();

      holdings.push({
        schemeCode,
        schemeName: cleanSchemeName,
        rawSchemeName: rawScheme,
        amcName: detail?.amcName || "",
        isin,
        folioNo: folioNo || detail?.folioNo || "",
        rta: detail?.rta || "",
        nominee: detail?.nominee || "",
        kycStatus: detail?.kycStatus || "",
        units,
        nav,
        invested,
        valuation,
        pnl,
        pnlPct,
        isActive: units > 0.0001 && valuation > 0,
      });
    }

    if (/Load Structures/i.test(pageText)) {
      inHoldingsSection = false;
    }
  }

  return holdings;
}

/**
 * Normalizes a CDSL CAS mutual fund scheme name to match against the AMFI funds.json catalog.
 */
const STRIP_WORDS = new Set([
  "direct",
  "regular",
  "plan",
  "growth",
  "option",
  "idcw",
  "dividend",
  "payout",
  "reinvestment",
  "mutual",
  "fund",
  "scheme",
  "open",
  "ended",
  "formerly",
  "erstwhile",
]);

function normalizeForMatch(str) {
  return String(str || "")
    .replace(/\([^)]*\)/g, " ") // remove "(formerly ...)"
    .replace(/([a-zA-Z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-zA-Z])/g, "$1 $2")
    .replace(/&/g, " and ")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function expandCapTokens(tokens) {
  const expanded = [];
  for (let i = 0; i < tokens.length; i++) {
    const current = tokens[i];
    const next = tokens[i + 1];
    if ((current === "mid" || current === "small" || current === "large" || current === "flexi" || current === "multi") && next === "cap") {
      expanded.push(`${current}cap`);
      i += 1;
      continue;
    }
    expanded.push(current);
  }
  return expanded;
}

function significantTokens(str) {
  return expandCapTokens(
    normalizeForMatch(str)
      .split(" ")
      .filter((t) => t.length > 0 && !STRIP_WORDS.has(t))
  );
}

const MATCH_DESCRIPTORS = new Set(["tax", "saver", "elss", "opportunities", "opportunity"]);

function leftoverMatchTokens(longerTokens, shorterTokens) {
  const shorter = new Set(shorterTokens);
  return longerTokens.filter((token) => !shorter.has(token) && !MATCH_DESCRIPTORS.has(token));
}

const TRANSACTION_LABEL_RE =
  /purchase|redemption|systematic|instalment|closing balance|opening balance/i;

export function looksLikeTransactionLabel(name) {
  return TRANSACTION_LABEL_RE.test(String(name || ""));
}

/**
 * When a statement reports invested cost, drop holdings with ₹0 invested.
 * Detailed CAS files often omit cost, so those holdings stay until cost is known.
 * Also drop leftover SIP/transaction text that an older parser stored as a fund name.
 */
export function keepHoldingsWithInvestment(holdings = []) {
  const rows = (Array.isArray(holdings) ? holdings : []).filter(
    (h) => !looksLikeTransactionLabel(h?.schemeName)
  );
  if (!rows.some((h) => Number(h?.invested) > 0)) return rows;
  return rows.filter((h) => Number(h?.invested) > 0);
}

/**
 * Matches parsed CDSL MF holdings against the dashboard's funds.json catalog.
 * Returns enriched holdings with:
 *  - matchedFund (best Direct Growth fund object from funds.json, or null)
 *  - liveNav, liveValuation, sinceStatementDelta, sinceStatementPct
 *  - category, assetClass, fundHouse, xirr1Y, xirr3Y, xirr5Y
 */
export function enrichHoldingsWithCatalog(holdings, catalogFunds) {
  if (!Array.isArray(catalogFunds) || catalogFunds.length === 0) {
    return holdings.map((h) => ({ ...h, matchedFund: null }));
  }

  // Collapse Direct/Regular and Growth/IDCW twins that differ only by casing.
  // Prefer Direct Growth so a Growth holding is not stored under the IDCW name.
  const bestByNorm = new Map();
  for (const f of catalogFunds) {
    const norm = normalizeForMatch(f.name);
    const score = catalogMatchScore(f);
    const prev = bestByNorm.get(norm);
    if (!prev || score < prev.score) {
      bestByNorm.set(norm, { fund: f, score });
    }
  }

  const indexed = Array.from(bestByNorm.values()).map(({ fund }) => {
    const norm = normalizeForMatch(fund.name);
    const tokens = significantTokens(fund.name);
    return { fund, norm, tokens, tokenSet: new Set(tokens) };
  });

  const normMap = new Map();
  for (const entry of indexed) {
    normMap.set(entry.norm, entry.fund);
  }

  return holdings.map((h) => {
    // Strip plan suffixes from CDSL scheme name
    const baseName = h.schemeName
      .replace(/\([^)]*\)/g, " ")
      .replace(/\s*Scheme Code\s*:\s*\S+/gi, " ")
      .replace(/\b(direct|regular)\s*(plan)?\s*-?\s*(growth|idcw|dividend)?\s*(plan|option)?/gi, " ")
      .replace(/-\s*growth\s*option/gi, " ")
      .replace(/-\s*growth\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    const norm = normalizeForMatch(baseName);
    let matchedFund = normMap.get(norm) || null;

    if (!matchedFund) {
      const qTokens = significantTokens(baseName);
      const qSet = new Set(qTokens);
      let bestScore = 0;
      let bestCandidate = null;

      for (const entry of indexed) {
        if (qTokens.length === 0 || entry.tokens.length === 0) continue;

        // Strong boost if normalized strings contain each other (both must be substantial)
        // and the leftover words do not change the scheme, such as Mid Cap vs a FoF named only by AMC.
        if (
          norm.length >= 8 &&
          entry.norm.length >= 8 &&
          (entry.norm === norm || entry.norm.includes(norm) || norm.includes(entry.norm))
        ) {
          const leftover = leftoverMatchTokens(
            qTokens.length >= entry.tokens.length ? qTokens : entry.tokens,
            qTokens.length >= entry.tokens.length ? entry.tokens : qTokens
          );
          if (leftover.length === 0) {
            const lenRatio = Math.min(norm.length, entry.norm.length) / Math.max(norm.length, entry.norm.length);
            const score = 0.85 + lenRatio * 0.14;
            if (score > bestScore) {
              bestScore = score;
              bestCandidate = entry.fund;
            }
            continue;
          }
        }

        let overlap = 0;
        for (const t of qSet) {
          if (entry.tokenSet.has(t)) overlap++;
        }
        if (overlap === 0) continue;

        // First token (AMC brand like axis, sbi, hdfc, quant, mirae, nippon, uti, tata, parag, helios, canara, mahindra) should match
        const firstMatches = qTokens[0] === entry.tokens[0];
        const recall = overlap / qSet.size;
        const precision = overlap / entry.tokenSet.size;
        const f1 = (2 * recall * precision) / (recall + precision);
        const adjusted = firstMatches ? f1 + 0.05 : f1 - 0.15;

        if (recall >= 0.72 && adjusted > bestScore) {
          bestScore = adjusted;
          bestCandidate = entry.fund;
        }
      }

      if (bestCandidate && bestScore >= 0.72) {
        matchedFund = bestCandidate;
      }
    }

    const liveNav = matchedFund?.nav ?? null;
    const liveValuation =
      liveNav !== null && h.isActive ? Number((h.units * liveNav).toFixed(2)) : null;
    const sinceStatementDelta =
      liveValuation !== null ? Number((liveValuation - h.valuation).toFixed(2)) : null;
    const sinceStatementPct =
      sinceStatementDelta !== null && h.valuation > 0
        ? Number(((sinceStatementDelta / h.valuation) * 100).toFixed(2))
        : null;
    const livePnl =
      liveValuation !== null ? Number((liveValuation - h.invested).toFixed(2)) : h.pnl;
    const livePnlPct =
      liveValuation !== null && h.invested > 0
        ? Number(((livePnl / h.invested) * 100).toFixed(2))
        : h.pnlPct;

    return {
      ...h,
      matchedFund,
      matchedName: matchedFund?.name || null,
      category: matchedFund?.cat || "Uncategorized",
      assetClass: matchedFund?.ac || "Equity",
      fundHouse: matchedFund?.fh || h.amcName || "Other",
      liveNav,
      liveNavDate: matchedFund?.navDt || null,
      liveValuation,
      sinceStatementDelta,
      sinceStatementPct,
      livePnl,
      livePnlPct,
      xirr1Y: matchedFund?.xirr?.[3] ?? null,
      xirr3Y: matchedFund?.xirr?.[4] ?? null,
      xirr5Y: matchedFund?.xirr?.[5] ?? null,
    };
  });
}

/**
 * Main entry point: parses a CDSL CAS PDF ArrayBuffer / Uint8Array.
 * Throws error with `err.name === "PasswordException"` if password is required or incorrect.
 */
export async function parseCdslCasPdf(arrayBuffer, password = undefined, pdfjsOverride = null) {
  const lib = pdfjsOverride || pdfjsLib;
  const data = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);

  const loadingTask = lib.getDocument({
    data,
    password: password || undefined,
    useSystemFonts: true,
  });

  const doc = await loadingTask.promise;
  const pagesLines = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    pagesLines.push(extractPageLines(content.items));
  }

  const meta = parseSummaryAndMeta(pagesLines);
  const monthlyValuation = parseMonthlyValuation(pagesLines);
  const { dematAccounts, folioDetails } = parseAccountDetails(pagesLines);
  const { dematHoldings, dematTransactions } = parseDematSection(pagesLines);
  const transactions = parseMfTransactions(pagesLines, folioDetails);
  const holdings = keepHoldingsWithInvestment(parseMfHoldings(pagesLines, folioDetails));

  // Compute totals from holdings if summary missed anything
  const totalInvested = holdings.reduce((s, h) => s + (h.invested || 0), 0);
  const totalMfValuation = holdings.reduce((s, h) => s + (h.valuation || 0), 0);
  const totalPnl = totalMfValuation - totalInvested;
  const totalPnlPct = totalInvested > 0 ? (totalPnl / totalInvested) * 100 : 0;

  if (!meta.mfFoliosValue && totalMfValuation > 0) {
    meta.mfFoliosValue = Number(totalMfValuation.toFixed(2));
  }
  if (!meta.totalValue) {
    meta.totalValue = Number((meta.mfFoliosValue + meta.dematValue).toFixed(2));
  }

  return {
    parsedAt: new Date().toISOString(),
    pageCount: doc.numPages,
    meta,
    summary: {
      totalInvested: Number(totalInvested.toFixed(2)),
      totalMfValuation: Number(totalMfValuation.toFixed(2)),
      totalDematValuation: Number((meta.dematValue || 0).toFixed(2)),
      totalPortfolioValue: Number((meta.totalValue || totalMfValuation).toFixed(2)),
      totalPnl: Number(totalPnl.toFixed(2)),
      totalPnlPct: Number(totalPnlPct.toFixed(2)),
      activeHoldingsCount: holdings.filter((h) => h.isActive).length,
      closedHoldingsCount: holdings.filter((h) => !h.isActive).length,
    },
    monthlyValuation,
    dematAccounts,
    dematHoldings,
    dematTransactions,
    folioDetails,
    transactions,
    holdings,
  };
}
