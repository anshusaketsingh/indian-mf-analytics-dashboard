/**
 * Client-side parser for MF Central Consolidated Account Summary PDFs.
 * Summary CAS lists current holdings, invested amount, NAV, and market value.
 * It does not include SIPs or transaction history.
 */

import { keepHoldingsWithInvestment, parseIndianNumber } from "./cdslParser";

const FOLIO_RE = /^(\d{6,16})\s+(.*)$/;
const CLIENT_RE = /^(\d{8}-\d{8})\s+(.*)$/;
const DATE_RE = /^\d{2}-[A-Za-z]{3}-\d{4}$/;
const NUMBER_RE = /^-?[\d,]+\.?\d*$/;
const GAIN_RE = /^\(?-?[\d,]+\.\d{2}\)?$/;
const PCT_RE = /\s*\(([+-][\d.]+%)\)\s*$/;
const SKIP_RE =
  /^(Consolidated Account Summary|\(\s*As on Date:|PAN\s*:|SoA Holdings|Invested Value|Folio No\.|Client Id|\(INR\)|Allocation|MFCentralCASSummary|Please note|For any queries|#IDCW|\*SoA|Total\s)/i;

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

function finishHolding(row) {
  const units = row.units || 0;
  const nav = row.nav || 0;
  const invested = row.invested || 0;
  const valuation = row.valuation || (units && nav ? Number((units * nav).toFixed(2)) : 0);
  const pnl = valuation - invested;
  return {
    schemeCode: "",
    schemeName: String(row.schemeName || "").replace(/\s+/g, " ").trim(),
    amcName: "",
    isin: "",
    folioNo: row.folioNo || "",
    units,
    nav,
    invested,
    valuation,
    pnl: Number(pnl.toFixed(2)),
    pnlPct: invested > 0 ? Number(((pnl / invested) * 100).toFixed(2)) : 0,
    isActive: units > 0.0001 && valuation > 0,
  };
}

function splitPercent(text) {
  const match = text.match(PCT_RE);
  if (!match) return { text, pct: null };
  return { text: text.slice(0, match.index).trim(), pct: match[1] };
}

function splitTrailingGain(text) {
  const match = text.match(/\s+(\(?-?[\d,]+\.\d{2}\)?)$/);
  if (!match || !GAIN_RE.test(match[1])) return { text, gain: null };
  return {
    text: text.slice(0, match.index).trim(),
    gain: match[1],
  };
}

function parseHoldingRow(folioNo, rest) {
  const tokens = rest.split(" ").filter(Boolean);
  if (tokens.length < 4) return null;

  const valuationToken = tokens.pop();
  const navToken = tokens.pop();
  if (!NUMBER_RE.test(valuationToken) || !NUMBER_RE.test(navToken)) return null;

  let asOnDate = "";
  if (tokens.length && DATE_RE.test(tokens[tokens.length - 1])) {
    asOnDate = tokens.pop();
  }

  const unitsToken = tokens.pop();
  const investedToken = tokens.pop();
  if (!unitsToken || !investedToken || !NUMBER_RE.test(unitsToken) || !NUMBER_RE.test(investedToken)) {
    return null;
  }

  return {
    folioNo,
    schemeName: tokens.join(" ").trim(),
    invested: parseIndianNumber(investedToken) || 0,
    units: parseIndianNumber(unitsToken) || 0,
    nav: parseIndianNumber(navToken) || 0,
    valuation: parseIndianNumber(valuationToken) || 0,
    asOnDate,
  };
}

export function looksLikeCamsSummary(pagesLines) {
  const text = flattenLines(pagesLines).slice(0, 20).join("\n");
  return /Consolidated Account Summary|MFCentralCASSummary/i.test(text);
}

export function parseCamsSummaryFromLines(pagesLines) {
  const lines = flattenLines(pagesLines);
  const asOn = lines.join("\n").match(/As on Date:\s*(\d{2}-[A-Za-z]{3}-\d{4})/i);
  const pan = lines.join("\n").match(/\bPAN\s*:\s*([A-Z]{5}[0-9]{4}[A-Z])\b/i);

  const holdings = [];
  let inTable = false;
  let pendingName = "";
  let lastHolding = null;
  let expectingNameTail = false;
  let soaTotal = 0;
  let dematTotal = 0;
  let inDemat = false;

  for (const raw of lines) {
    const { text: withoutPct } = splitPercent(raw);
    const text = withoutPct;

    if (/^Client Id\b/i.test(text)) {
      inTable = true;
      inDemat = true;
      pendingName = "";
      expectingNameTail = false;
      continue;
    }
    if (/^Folio No\./i.test(text)) {
      inTable = true;
      inDemat = false;
      pendingName = "";
      expectingNameTail = false;
      continue;
    }
    if (!inTable) continue;
    if (/MFCentralCASSummary/i.test(text)) continue;

    const totalMatch = text.match(/^Total\s+([\d,]+\.\d{2})$/i);
    if (totalMatch) {
      const value = parseIndianNumber(totalMatch[1]) || 0;
      if (inDemat) dematTotal = value;
      else soaTotal = value;
      pendingName = "";
      expectingNameTail = false;
      continue;
    }

    if (SKIP_RE.test(text) || GAIN_RE.test(text)) {
      expectingNameTail = false;
      continue;
    }

    const folioMatch = text.match(FOLIO_RE) || text.match(CLIENT_RE);
    if (folioMatch) {
      const parsed = parseHoldingRow(folioMatch[1], folioMatch[2]);
      if (parsed) {
        const rowHadName = Boolean(parsed.schemeName);
        if (pendingName) {
          parsed.schemeName = `${pendingName} ${parsed.schemeName}`.trim();
          pendingName = "";
        }
        const holding = finishHolding(parsed);
        if (holding.schemeName || holding.isActive) {
          holdings.push(holding);
          lastHolding = holding;
          expectingNameTail = !rowHadName;
        }
        continue;
      }
    }

    const trailing = splitTrailingGain(text);
    const fragment = trailing.text;
    if (!fragment) continue;
    if (expectingNameTail && lastHolding) {
      lastHolding.schemeName = `${lastHolding.schemeName} ${fragment}`.replace(/\s+/g, " ").trim();
      expectingNameTail = false;
      continue;
    }
    pendingName = `${pendingName} ${fragment}`.replace(/\s+/g, " ").trim();
  }

  const active = holdings.filter((h) => h.isActive);
  const funded = keepHoldingsWithInvestment(active);
  const droppedZeroInvestment = funded.length !== active.length;
  const soaHoldings = funded.filter((h) => !h.folioNo.includes("-"));
  const dematHoldings = funded.filter((h) => h.folioNo.includes("-"));
  const totalInvested = soaHoldings.reduce((s, h) => s + (h.invested || 0), 0);
  const totalMfValuation = droppedZeroInvestment
    ? soaHoldings.reduce((s, h) => s + (h.valuation || 0), 0)
    : soaTotal || soaHoldings.reduce((s, h) => s + (h.valuation || 0), 0);
  const totalDematValuation = droppedZeroInvestment
    ? dematHoldings.reduce((s, h) => s + (h.valuation || 0), 0)
    : dematTotal || dematHoldings.reduce((s, h) => s + (h.valuation || 0), 0);
  const totalPortfolioValue = Number((totalMfValuation + totalDematValuation).toFixed(2));
  const totalPnl = totalMfValuation - totalInvested;
  const asOnDate = asOn ? asOn[1] : funded.find((h) => h.asOnDate)?.asOnDate || "";
  const folioSet = new Set(funded.map((h) => h.folioNo).filter(Boolean));

  return {
    parsedAt: new Date().toISOString(),
    source: "mfcentral",
    meta: {
      investorName: "",
      pan: pan ? pan[1].toUpperCase() : "",
      casId: "",
      periodFrom: asOnDate,
      periodTo: asOnDate,
      asOnDate,
      totalValue: totalPortfolioValue,
      mfFoliosValue: Number(totalMfValuation.toFixed(2)),
      dematValue: Number(totalDematValuation.toFixed(2)),
      folioCount: folioSet.size,
      source: "mfcentral",
      statementType: "summary",
    },
    summary: {
      totalInvested: Number(totalInvested.toFixed(2)),
      totalMfValuation: Number(totalMfValuation.toFixed(2)),
      totalDematValuation: Number(totalDematValuation.toFixed(2)),
      totalPortfolioValue,
      totalPnl: Number(totalPnl.toFixed(2)),
      totalPnlPct: totalInvested > 0 ? Number(((totalPnl / totalInvested) * 100).toFixed(2)) : 0,
      activeHoldingsCount: funded.length,
      closedHoldingsCount: holdings.length - funded.length,
    },
    monthlyValuation: [],
    holdings: funded,
    transactions: [],
  };
}
