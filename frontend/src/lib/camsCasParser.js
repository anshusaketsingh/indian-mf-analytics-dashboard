/**
 * Client-side parser for CAMS / KFintech / MF Central Consolidated Account Statements.
 * Runs entirely in the browser. Maps Detailed CAS tables onto the same holdings /
 * transactions shape used by the CDSL parser.
 */

import * as pdfjsLib from "pdfjs-dist";
import { extractPageLines, keepHoldingsWithInvestment, parseIndianNumber } from "./cdslParser";
import { looksLikeCamsSummary, parseCamsSummaryFromLines } from "./camsCasSummaryParser";

if (typeof window !== "undefined" && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url
  ).toString();
}

const DATE_RE = /^(\d{2}-[A-Za-z]{3}-\d{4})\b/;
const FULL_ISIN_RE = /\b(INF[0-9A-Z]{8}\d)\b/i;
const FOLIO_RE = /Folio\s*No\s*:\s*([0-9]+(?:\s*\/\s*[0-9]+)?)/i;
const OPEN_BAL_RE = /Opening\s+Unit\s+Balance\s*:?\s*([\d,.]+)/i;
const CLOSE_BAL_RE = /Closing\s+Unit\s+Balance\s*:?\s*([\d,.]+)/i;
const NAV_RE =
  /(?:NAV\s+on|Nav\s+as\s+on)\s+(\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*(?:INR\s*)?([\d,.]+)/i;
const COST_RE = /Total\s+Cost\s+Value\s*:?\s*([\d,.]+)/i;
const VALUE_RE =
  /(?:Market\s+Value|Valuation)\s+on\s+(\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*(?:INR\s*)?([\d,.]+)/i;
const PERIOD_RE =
  /(?:From Date\s*:\s*)?(\d{2}-[A-Za-z]{3}-\d{4})\s+To(?:\s+Date)?\s*:?\s*(\d{2}-[A-Za-z]{3}-\d{4})/i;
const TX_NUMS_RE =
  /(\(?-?[\d,]+\.\d{2}\)?)\s+(\(?-?[\d,]+\.\d{3,4}\)?)\s+([\d,]+\.\d{2,4})\s+([\d,]+\.\d{3,4})\s*$/;
const STAMP_RE = /stamp\s*duty/i;
const SKIP_LINE_RE =
  /^(page\s+\d+\s+of\s+\d+|cams.?cas|kfin.?cas|consolidated account statement|date\s+transaction|amount|units|nav|unit\s*balance|\(inr\)|portfolio summary|cost value|market value|mutual fund)$/i;

function parseSignedNumber(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const negative = /^\(.*\)$/.test(text) || text.startsWith("-");
  const value = parseIndianNumber(text.replace(/[()]/g, ""));
  if (value === null) return null;
  return negative ? -Math.abs(value) : value;
}

function flattenLines(pagesLines) {
  const lines = [];
  for (const page of pagesLines || []) {
    for (const line of page || []) {
      const text = String(line.text || "").replace(/\s+/g, " ").trim();
      if (text) lines.push(text);
    }
  }
  return lines;
}

function isAmcHeader(text) {
  if (!text || text.length > 70) return false;
  if (/ISIN|Folio|Scheme|Opening|Closing|Registrar|Advisor|Statement|Transaction/i.test(text)) {
    return false;
  }
  return /(Mutual Fund|Asset Management(?: Company)?)$/i.test(text);
}

function isNoiseLine(text) {
  return SKIP_LINE_RE.test(text) || /^CAMSCASWS|^KFINCASWS/i.test(text);
}

function cleanSchemeName(raw) {
  return String(raw || "")
    .replace(/\bISIN\s*:\s*INF[0-9A-Z]{8}\d\b/gi, " ")
    .replace(/\(Advisor\s*:[\s\S]*$/i, " ")
    .replace(/Registrar\s*:\s*\S+/gi, " ")
    .replace(/\(Non-?Demat\)/gi, " ")
    .replace(/\(Demat\)/gi, " ")
    .replace(/^[A-Z0-9]{3,12}\s*-\s*/i, "")
    .replace(/\s+-\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function schemeCodeFromHeader(raw) {
  const match = String(raw || "").match(/^([A-Z0-9]{3,12})\s*-/i);
  return match ? match[1] : "";
}

function classifyTransaction(description, amount) {
  const desc = String(description || "");
  if (/redemption|switch\s*out|swp|reversal/i.test(desc) || (amount !== null && amount < 0)) {
    return "Redemption";
  }
  if (/sip|systematic/i.test(desc)) return "SIP";
  return "Purchase";
}

function parseMeta(lines) {
  const combined = lines.slice(0, 80).join("\n");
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
    folioCount: 0,
    source: "mfcentral",
    statementType: "detailed",
  };

  const period = combined.match(PERIOD_RE);
  if (period) {
    meta.periodFrom = period[1];
    meta.periodTo = period[2];
    meta.asOnDate = period[2];
  }

  const pan = combined.match(/\bPAN\s*:\s*([A-Z]{5}[0-9]{4}[A-Z])\b/i);
  if (pan) meta.pan = pan[1].toUpperCase();

  const total = lines.find((line) => /^Total\s+[\d,]+\.\d{2}\s+[\d,]+\.\d{2}$/i.test(line));
  if (total) {
    const nums = total.match(/[\d,]+\.\d{2}/g);
    if (nums?.length) {
      meta.mfFoliosValue = parseIndianNumber(nums[nums.length - 1]) || 0;
      meta.totalValue = meta.mfFoliosValue;
    }
  }

  return meta;
}

function emptyScheme() {
  return {
    schemeCode: "",
    schemeName: "",
    amcName: "",
    isin: "",
    folioNo: "",
    units: 0,
    nav: 0,
    invested: 0,
    valuation: 0,
    asOnDate: "",
  };
}

function applySchemeHeader(scheme, headerText) {
  const isinMatch = headerText.match(FULL_ISIN_RE);
  if (isinMatch) scheme.isin = isinMatch[1].toUpperCase();
  const code = schemeCodeFromHeader(headerText);
  if (code) scheme.schemeCode = code;
  const name = cleanSchemeName(headerText);
  if (name) scheme.schemeName = name;
}

function finishHolding(scheme) {
  const units = scheme.units || 0;
  const nav = scheme.nav || 0;
  const invested = scheme.invested || 0;
  const valuation = scheme.valuation || (units && nav ? Number((units * nav).toFixed(2)) : 0);
  const pnl = valuation - invested;
  return {
    schemeCode: scheme.schemeCode,
    schemeName: scheme.schemeName,
    amcName: scheme.amcName,
    isin: scheme.isin,
    folioNo: scheme.folioNo,
    units,
    nav,
    invested,
    valuation,
    pnl: Number(pnl.toFixed(2)),
    pnlPct: invested > 0 ? Number(((pnl / invested) * 100).toFixed(2)) : 0,
    isActive: units > 0.0001 && valuation > 0,
  };
}

/**
 * Parses flattened CAMS / KFintech / MF Central CAS lines into the dashboard statement shape.
 */
export function parseCamsCasFromLines(pagesLines) {
  const lines = flattenLines(pagesLines);
  const meta = parseMeta(lines);
  const holdings = [];
  const transactions = [];

  let currentAmc = "";
  let currentFolio = "";
  let currentScheme = emptyScheme();
  let headerBuf = [];
  let inScheme = false;
  let pendingTx = "";

  const commitHeader = () => {
    if (!headerBuf.length) return;
    applySchemeHeader(currentScheme, headerBuf.join(" "));
    headerBuf = [];
  };

  const pushHolding = () => {
    if (!currentScheme.schemeName && !currentScheme.isin && !currentScheme.units) return;
    holdings.push(finishHolding(currentScheme));
    currentScheme = {
      ...emptyScheme(),
      amcName: currentAmc,
      folioNo: currentFolio,
    };
  };

  const consumeTransaction = (raw) => {
    const text = raw.replace(/\s+/g, " ").trim();
    const dateMatch = text.match(DATE_RE);
    if (!dateMatch) return false;
    const date = dateMatch[1];
    const rest = text.slice(date.length).trim();

    if (STAMP_RE.test(rest) || /^\*+/.test(rest) || /nominee|kyc|address|sip registered|sip cancelled/i.test(rest)) {
      return true;
    }

    const nums = rest.match(TX_NUMS_RE);
    if (!nums) return false;

    const description = rest.slice(0, nums.index).trim();
    const amount = parseSignedNumber(nums[1]);
    const units = parseSignedNumber(nums[2]);
    const nav = parseIndianNumber(nums[3]);
    if (amount === null || amount === 0) return true;
    if (/SIPRegistered|SIPCancelled|Address Updated|Consolidation Of Folios|Insufficient Balance/i.test(description)) {
      return true;
    }

    transactions.push({
      date,
      amc: currentAmc,
      scheme: currentScheme.schemeName || description,
      isin: currentScheme.isin,
      folioNo: currentScheme.folioNo || currentFolio,
      type: classifyTransaction(description, amount),
      description,
      amount,
      nav,
      units,
    });
    return true;
  };

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    if (isNoiseLine(text)) continue;

    if (pendingTx) {
      const combined = `${pendingTx} ${text}`;
      if (consumeTransaction(combined)) {
        pendingTx = "";
        continue;
      }
      if (DATE_RE.test(text) || CLOSE_BAL_RE.test(text) || OPEN_BAL_RE.test(text) || isAmcHeader(text)) {
        pendingTx = "";
      } else {
        pendingTx = combined;
        continue;
      }
    }

    if (isAmcHeader(text)) {
      if (inScheme) pushHolding();
      currentAmc = text;
      inScheme = false;
      continue;
    }

    if (/^Nominee\s+\d/i.test(text)) continue;

    if (FOLIO_RE.test(text) && !DATE_RE.test(text)) {
      const folioMatch = text.match(FOLIO_RE);
      currentFolio = folioMatch ? folioMatch[1].replace(/\s+/g, " ").trim() : currentFolio;
      const panMatch = text.match(/\bPAN\s*:\s*([A-Z0-9]{10})\b/i);
      if (panMatch && !meta.pan) meta.pan = panMatch[1].toUpperCase();
      continue;
    }

    const openMatch = text.match(OPEN_BAL_RE);
    if (openMatch) {
      const headerText = text.replace(OPEN_BAL_RE, " ").replace(/\s+/g, " ").trim();
      if (headerText) applySchemeHeader(currentScheme, headerText);
      commitHeader();
      currentScheme.amcName = currentAmc;
      currentScheme.folioNo = currentFolio;
      inScheme = true;
      continue;
    }

    if (!inScheme && (/ISIN\s*:/i.test(text) || FULL_ISIN_RE.test(text) || /^[A-Z0-9]{3,12}\s*-/.test(text))) {
      headerBuf.push(text);
      continue;
    }

    if (!inScheme && headerBuf.length && !DATE_RE.test(text) && !CLOSE_BAL_RE.test(text)) {
      headerBuf.push(text);
      continue;
    }

    const closeMatch = text.match(CLOSE_BAL_RE);
    if (closeMatch) {
      currentScheme.units = parseIndianNumber(closeMatch[1]) || 0;
      const navMatch = text.match(NAV_RE);
      if (navMatch) {
        currentScheme.nav = parseIndianNumber(navMatch[2]) || 0;
        currentScheme.asOnDate = navMatch[1];
        if (!meta.asOnDate) meta.asOnDate = navMatch[1];
      }
      const costMatch = text.match(COST_RE);
      if (costMatch) currentScheme.invested = parseIndianNumber(costMatch[1]) || 0;
      const valueMatch = text.match(VALUE_RE);
      if (valueMatch) {
        currentScheme.valuation = parseIndianNumber(valueMatch[2]) || 0;
        currentScheme.asOnDate = valueMatch[1];
        if (!meta.asOnDate) meta.asOnDate = valueMatch[1];
      }
      // Footer values may continue on the next lines.
      for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        const next = lines[j];
        if (DATE_RE.test(next) || FOLIO_RE.test(next) || OPEN_BAL_RE.test(next) || isAmcHeader(next)) break;
        const nextNav = next.match(NAV_RE);
        if (nextNav) {
          currentScheme.nav = parseIndianNumber(nextNav[2]) || currentScheme.nav;
          currentScheme.asOnDate = nextNav[1];
        }
        const nextCost = next.match(COST_RE);
        if (nextCost) currentScheme.invested = parseIndianNumber(nextCost[1]) || currentScheme.invested;
        const nextValue = next.match(VALUE_RE);
        if (nextValue) currentScheme.valuation = parseIndianNumber(nextValue[2]) || currentScheme.valuation;
      }
      pushHolding();
      inScheme = false;
      continue;
    }

    if (DATE_RE.test(text) && inScheme) {
      if (!consumeTransaction(text)) pendingTx = text;
    }
  }

  if (pendingTx) consumeTransaction(pendingTx);
  if (inScheme) pushHolding();

  const funded = keepHoldingsWithInvestment(holdings);
  const folioSet = new Set(funded.map((h) => h.folioNo).filter(Boolean));
  meta.folioCount = folioSet.size;

  const totalInvested = funded.reduce((s, h) => s + (h.invested || 0), 0);
  const totalMfValuation = funded.reduce((s, h) => s + (h.valuation || 0), 0);
  const totalPnl = totalMfValuation - totalInvested;
  if (!meta.mfFoliosValue) meta.mfFoliosValue = Number(totalMfValuation.toFixed(2));
  if (!meta.totalValue) meta.totalValue = meta.mfFoliosValue;

  return {
    parsedAt: new Date().toISOString(),
    source: "mfcentral",
    meta,
    summary: {
      totalInvested: Number(totalInvested.toFixed(2)),
      totalMfValuation: Number(totalMfValuation.toFixed(2)),
      totalDematValuation: 0,
      totalPortfolioValue: Number((meta.totalValue || totalMfValuation).toFixed(2)),
      totalPnl: Number(totalPnl.toFixed(2)),
      totalPnlPct: totalInvested > 0 ? Number(((totalPnl / totalInvested) * 100).toFixed(2)) : 0,
      activeHoldingsCount: funded.filter((h) => h.isActive).length,
      closedHoldingsCount: funded.filter((h) => !h.isActive).length,
    },
    monthlyValuation: [],
    holdings: funded,
    transactions,
  };
}

export function looksLikeCamsCas(pagesLines) {
  const text = flattenLines(pagesLines).slice(0, 60).join("\n");
  return /Opening\s+Unit\s+Balance|CAMSCASWS|KFINCASWS|CAMS and KFintech|friendly initiative by CAMS/i.test(
    text
  );
}

async function readPdfPages(arrayBuffer, password, pdfjsOverride = null) {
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
  return { doc, pagesLines };
}

export async function parseCamsCasPdf(arrayBuffer, password = undefined, pdfjsOverride = null) {
  const { doc, pagesLines } = await readPdfPages(arrayBuffer, password, pdfjsOverride);
  const parsed = looksLikeCamsSummary(pagesLines)
    ? parseCamsSummaryFromLines(pagesLines)
    : parseCamsCasFromLines(pagesLines);
  parsed.pageCount = doc.numPages;
  return parsed;
}
