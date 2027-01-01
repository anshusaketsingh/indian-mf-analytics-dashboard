/**
 * Risk-to-reward scoring for funds already held in a CAS statement.
 * SIP candidates use 3-year SIP XIRR, with 5-year then 1-year fallback.
 * Loss-making exits use lumpsum CAGR, recovery time, and risk-to-reward.
 * Switch targets check funds already held first, then a new fund in the
 * same segment only if no existing holding is a better home. Ranking also
 * penalises adding more money to an already large fund. Sectoral and thematic
 * funds are judged by that fund's own portfolio weight, not by the whole
 * sectoral or thematic bucket. A new sectoral or thematic fund is the same
 * segment only when it shares the losing fund's theme, such as defence with
 * defence or pharma with healthcare.
 * Rolling SIP stats need longer NAV history than the dashboard currently stores.
 */

const CAGR_LAG_POINTS = 1.5;
const RECOVERY_LAG_YEARS = 1;

const CASH_LIKE = new Set([
  "Arbitrage Fund",
  "Liquid Fund",
  "Overnight Fund",
  "Money Market Fund",
  "Ultra Short Duration Fund",
]);

const CATEGORY_RISK = {
  "Overnight Fund": 1,
  "Liquid Fund": 1.5,
  "Money Market Fund": 2,
  "Ultra Short Duration Fund": 2.5,
  "Arbitrage Fund": 3,
  "Large Cap Fund": 14,
  "Index Funds": 15,
  "Flexi Cap Fund": 17,
  "Large & Mid Cap Fund": 18,
  ELSS: 18,
  "Contra Fund": 20,
  "Mid Cap Fund": 21,
  "Small Cap Fund": 25,
  "Sectoral/ Thematic": 27,
  "Sectoral/Thematic": 27,
  "Sectoral Fund": 27,
  "Thematic Fund": 27,
};

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function median(values) {
  const nums = values.filter(finite).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function stdDev(nums) {
  if (!nums || nums.length < 2) return null;
  const mean = nums.reduce((sum, n) => sum + n, 0) / nums.length;
  const variance = nums.reduce((sum, n) => sum + (n - mean) ** 2, 0) / (nums.length - 1);
  return Math.sqrt(variance);
}

function categoryRisk(category) {
  return CATEGORY_RISK[category] ?? 18;
}

export function isCashLikeCategory(category) {
  return CASH_LIKE.has(category);
}

export function isElssCategory(category) {
  return String(category || "").toUpperCase() === "ELSS";
}

const INDEX_SECTOR =
  /\b(bank|pharma|auto|it|fmcg|metal|realty|infra|infrastructure|energy|healthcare|financial|psu|consumption|manufacturing|commodity|commodities|defence|media|capital markets?|housing)\b/i;

const SECTOR_THEME_RULES = [
  ["healthcare", /\b(pharma|healthcare|health\s*care|health\s+and\s+wellness|healthcare\s+opportunities)\b/i],
  ["defence", /\b(defence|defense)\b/i],
  ["psu", /\bpsu\b/i],
  ["infrastructure", /\b(infra|infrastructure|build\s+india|t\.?i\.?g\.?e\.?r)\b/i],
  ["power", /\bpower\b/i],
  ["banking", /\b(bank|banking|bfsi|financials?(?:\s+services)?)\b/i],
  ["consumption", /\b(consumption|consumer|fmcg)\b/i],
  ["technology", /\b(technology|digital|teck)\b/i],
  ["manufacturing", /\bmanufactur/i],
  ["energy", /\b(energy|resources|commodit|comma)\b/i],
  ["housing", /\bhousing\b/i],
  ["transport", /\b(transport|logistics)\b/i],
  ["mnc", /\bmnc\b/i],
  ["business-cycle", /\bbusiness\s+cycles?\b/i],
  ["esg", /\b(esg|ethical)\b/i],
  ["innovation", /\binnovat/i],
  ["momentum", /\bmomentum\b/i],
  ["conglomerate", /\bconglomerate/i],
  ["auto", /\b(auto|automobile|automotive)\b/i],
  ["international", /\b(international|asian|japan|taiwan|us\s+(?:bluechip|equity)|overseas|global)\b/i],
  ["quality", /\bquality\b/i],
  ["ipo", /\b(ipo|recently\s+listed)\b/i],
  ["quant-style", /\b(quantamental|quant\s+fund|active\s+quant)\b/i],
];

const GENERIC_THEME_TOKENS = new Set([
  "fund",
  "the",
  "and",
  "of",
  "india",
  "indian",
  "equity",
  "opportunities",
  "opportunity",
  "strategy",
  "plan",
  "direct",
  "growth",
  "sector",
  "thematic",
  "sectoral",
]);

function stripFundHouse(name, fundHouse) {
  let text = String(name || "");
  const house = String(fundHouse || "")
    .replace(/\s*mutual\s*fund$/i, "")
    .replace(/\s*asset\s*management.*$/i, "")
    .trim();
  if (house) {
    const escaped = house.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`^${escaped}\\s+`, "i"), "");
  }
  return text.replace(/\s+/g, " ").trim();
}

function sectorThemes(fund) {
  const text = stripFundHouse(fund?.name, fund?.fh);
  const themes = new Set();
  for (const [theme, pattern] of SECTOR_THEME_RULES) {
    if (pattern.test(text)) themes.add(theme);
  }
  return themes;
}

function distinctiveThemeTokens(fund) {
  return stripFundHouse(fund?.name, fund?.fh)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((token) => token.length > 2 && !GENERIC_THEME_TOKENS.has(token));
}

function sameSectorTheme(sourceFund, candidateFund) {
  const sourceThemes = sectorThemes(sourceFund);
  const candidateThemes = sectorThemes(candidateFund);
  if (sourceThemes.size && candidateThemes.size) {
    for (const theme of sourceThemes) {
      if (candidateThemes.has(theme)) return true;
    }
    return false;
  }
  if (sourceThemes.size || candidateThemes.size) return false;
  const sourceTokens = new Set(distinctiveThemeTokens(sourceFund));
  return distinctiveThemeTokens(candidateFund).some((token) => sourceTokens.has(token));
}

function isCatalogPlan(fund) {
  return (fund?.ip === "Direct" || fund?.ip === "ETF") && fund?.pt === "Growth";
}

function catalogCagr(fund, require3Y = false) {
  if (finite(fund?.cagr?.[4]) && (fund.ageM == null || fund.ageM >= 36)) {
    return { cagr: fund.cagr[4], horizon: "3Y" };
  }
  if (!require3Y && finite(fund?.cagr?.[3]) && (fund.ageM == null || fund.ageM >= 12)) {
    return { cagr: fund.cagr[3], horizon: "1Y" };
  }
  return { cagr: null, horizon: null };
}

function indexMarket(name) {
  return /nasdaq|s&p\s*500|hang seng|fang|nyse|\bus\b|global/i.test(String(name || ""))
    ? "overseas"
    : "domestic";
}

function indexSize(name) {
  const n = String(name || "").toLowerCase();
  if (/small\s*cap|smallcap/.test(n)) return "small";
  if (/mid\s*cap|midcap/.test(n)) return "mid";
  return "broad";
}

function indexSignature(name) {
  const match = String(name || "")
    .toLowerCase()
    .match(/(nifty|sensex|nasdaq|s&p).*$/);
  return match ? match[0].replace(/[^a-z0-9]+/g, " ").trim() : String(name || "").toLowerCase();
}

export function sameSegment(sourceFund, candidateFund, category) {
  if (!candidateFund) return false;
  const sourceCategory = sourceFund?.cat || category;
  if (isSectoralCategory(sourceCategory) || isSectoralCategory(category)) {
    if (!isSectoralCategory(candidateFund.cat)) return false;
    return sameSectorTheme(sourceFund || { name: "", cat: category }, candidateFund);
  }
  if (candidateFund.cat !== category) return false;
  if (category !== "Index Funds") return true;
  const sourceName = sourceFund?.name || "";
  const candidateName = candidateFund.name || "";
  if (indexMarket(sourceName) !== indexMarket(candidateName)) return false;
  if (indexSize(sourceName) !== indexSize(candidateName)) return false;
  if (indexSignature(sourceName) === indexSignature(candidateName)) return false;
  const sourceSector = INDEX_SECTOR.test(sourceName);
  const candidateSector = INDEX_SECTOR.test(candidateName);
  if (sourceSector !== candidateSector) return false;
  return true;
}

const FUND_SOFT_SHARE = 0.08;
const FUND_HARD_SHARE = 0.12;
const CATEGORY_SOFT_SHARE = 0.15;
const CATEGORY_HARD_SHARE = 0.22;
const RATIO_EDGE = 1.15;

function isSectoralCategory(category) {
  const cat = String(category || "").toLowerCase();
  return cat.includes("sectoral") || cat.includes("thematic");
}

function lumpsumRatio(cagr, risk) {
  if (!finite(cagr) || !finite(risk) || risk <= 0 || cagr <= 0) return null;
  return cagr / risk;
}

function holdingName(row) {
  return row?.matchedName || row?.matchedFund?.name || row?.name || null;
}

function portfolioMaps(holdings) {
  let total = 0;
  const byName = new Map();
  const byCat = new Map();
  for (const holding of holdings || []) {
    const value = Number(holding.value) || 0;
    total += value;
    const name = holdingName(holding);
    const cat = holding.category || holding.matchedFund?.cat;
    if (name) byName.set(name, (byName.get(name) || 0) + value);
    if (cat) byCat.set(cat, (byCat.get(cat) || 0) + value);
  }
  return { total, byName, byCat };
}

function concentrationView(row, destName, destCat, maps) {
  const { total, byName, byCat } = maps;
  if (!(total > 0)) {
    return { penalty: 0, fundShare: 0, catShare: 0, note: null };
  }
  const sourceValue = Number(row.value) || 0;
  const fundShare = ((byName.get(destName) || 0) + sourceValue) / total;
  let destCatValue = byCat.get(destCat) || 0;
  if (destCat !== row.category) destCatValue += sourceValue;
  const catShare = destCatValue / total;
  let penalty = 0;
  penalty += Math.max(0, fundShare - FUND_SOFT_SHARE) * 12;
  // Sectoral and thematic funds are different themes, so judge them by the fund's own weight.
  if (!isSectoralCategory(destCat)) {
    penalty += Math.max(0, catShare - CATEGORY_SOFT_SHARE) * 8;
  }
  if (fundShare > FUND_HARD_SHARE) penalty += 1;
  if (!isSectoralCategory(destCat) && destCat !== row.category && catShare > CATEGORY_HARD_SHARE) {
    penalty += 0.5;
  }
  let note = null;
  if (fundShare > FUND_SOFT_SHARE) {
    note = `${destName} would be ${(fundShare * 100).toFixed(1)}% of the portfolio`;
  } else if (!isSectoralCategory(destCat) && destCat !== row.category && catShare > CATEGORY_SOFT_SHARE) {
    note = `${destCat} would become ${(catShare * 100).toFixed(1)}% of the portfolio`;
  }
  return { penalty, fundShare, catShare, note };
}

function fundRisk(fund, score, navSeries) {
  if (finite(score?.risk)) return score.risk;
  return scoreFund(fund, findNavSeries(navSeries, fund))?.risk ?? null;
}

function betterSwitch(current, challenger) {
  if (!challenger) return current;
  if (!current) return challenger;
  if (challenger.adjustedRatio > current.adjustedRatio) return challenger;
  if (challenger.adjustedRatio < current.adjustedRatio) return current;
  if (challenger.ratio > current.ratio) return challenger;
  if (challenger.ratio < current.ratio) return current;
  if (challenger.cagr > current.cagr) return challenger;
  return current.source === "held" ? current : challenger;
}

function beatsCurrent(target, currentCagr, currentRatio) {
  if (!target) return false;
  if (finite(currentRatio) && finite(target.ratio) && target.ratio >= currentRatio * RATIO_EDGE) {
    return true;
  }
  return finite(currentCagr) && finite(target.cagr) && target.cagr >= currentCagr + 1.5;
}

export function pickSwitchTargets(row, holdings, catalogFunds, navSeries) {
  const category = row.category;
  const sourceFund = row.matchedFund;
  const currentName = holdingName(row);
  const require3Y = finite(sourceFund?.cagr?.[4]);
  const currentMetric = catalogCagr(sourceFund, require3Y);
  const currentRisk = fundRisk(sourceFund, row.score, navSeries);
  const currentRatio = lumpsumRatio(currentMetric.cagr, currentRisk);
  const maps = portfolioMaps(holdings);
  const heldNames = new Set(
    (holdings || []).map((holding) => holdingName(holding)).filter(Boolean)
  );
  let heldBest = null;
  let heldRawBest = null;

  for (const other of holdings || []) {
    const otherName = holdingName(other);
    if (!otherName || otherName === currentName || !other.matchedFund) continue;
    if ((other.gain ?? 0) < 0) continue;
    if (!isCashLikeCategory(category) && isCashLikeCategory(other.category)) continue;
    if (!isElssCategory(category) && isElssCategory(other.category)) continue;
    const metric = catalogCagr(other.matchedFund, require3Y);
    if (!finite(metric.cagr) || metric.cagr <= 0) continue;
    if (finite(currentMetric.cagr) && metric.cagr < currentMetric.cagr) continue;
    const risk = fundRisk(other.matchedFund, other.score, navSeries);
    const ratio = lumpsumRatio(metric.cagr, risk);
    if (!finite(ratio)) continue;
    const concentration = concentrationView(row, otherName, other.category, maps);
    const candidate = {
      name: otherName,
      cagr: metric.cagr,
      horizon: metric.horizon,
      source: "held",
      risk: Number(risk.toFixed(2)),
      ratio: Number(ratio.toFixed(3)),
      adjustedRatio: Number((ratio / (1 + concentration.penalty)).toFixed(3)),
      fundShare: Number((concentration.fundShare * 100).toFixed(1)),
      catShare: Number((concentration.catShare * 100).toFixed(1)),
      concentrationNote: concentration.note,
      category: other.category,
    };
    heldRawBest = betterSwitch(heldRawBest, { ...candidate, adjustedRatio: candidate.ratio });
    heldBest = betterSwitch(heldBest, candidate);
  }

  let segmentBest = null;
  for (const fund of catalogFunds || []) {
    if (!isCatalogPlan(fund) || fund.name === currentName) continue;
    if (heldNames.has(fund.name)) continue;
    if (!sameSegment(sourceFund, fund, category)) continue;
    if (isCashLikeCategory(category) !== isCashLikeCategory(fund.cat)) continue;
    const metric = catalogCagr(fund, require3Y);
    if (!finite(metric.cagr) || metric.cagr <= 0) continue;
    if (finite(currentMetric.cagr) && metric.cagr < currentMetric.cagr) continue;
    const risk = fundRisk(fund, null, navSeries);
    const ratio = lumpsumRatio(metric.cagr, risk);
    if (!finite(ratio)) continue;
    const concentration = concentrationView(row, fund.name, fund.cat, maps);
    segmentBest = betterSwitch(segmentBest, {
      name: fund.name,
      cagr: metric.cagr,
      horizon: metric.horizon,
      source: "segment",
      risk: Number(risk.toFixed(2)),
      ratio: Number(ratio.toFixed(3)),
      adjustedRatio: Number((ratio / (1 + concentration.penalty)).toFixed(3)),
      fundShare: Number((concentration.fundShare * 100).toFixed(1)),
      catShare: Number((concentration.catShare * 100).toFixed(1)),
      concentrationNote: concentration.note,
      category: fund.cat,
    });
  }

  const heldUsable = beatsCurrent(heldBest, currentMetric.cagr, currentRatio) ? heldBest : null;
  const segmentUsable = beatsCurrent(segmentBest, currentMetric.cagr, currentRatio)
    ? segmentBest
    : null;
  const best = heldUsable || segmentUsable || heldBest || segmentBest;
  let concentrationSkip = null;
  if (heldRawBest && best && heldRawBest.name !== best.name && heldRawBest.concentrationNote) {
    concentrationSkip = {
      name: heldRawBest.name,
      note: heldRawBest.concentrationNote,
      ratio: heldRawBest.ratio,
      cagr: heldRawBest.cagr,
    };
  } else if (heldRawBest && best && heldRawBest.name !== best.name && heldRawBest.ratio > (best.ratio || 0)) {
    concentrationSkip = {
      name: heldRawBest.name,
      note: `${heldRawBest.category} concentration lowers its switch score`,
      ratio: heldRawBest.ratio,
      cagr: heldRawBest.cagr,
    };
  }

  return {
    held: heldBest,
    segment: segmentBest,
    best,
    currentRatio: finite(currentRatio) ? Number(currentRatio.toFixed(3)) : null,
    concentrationSkip,
  };
}

export function navRiskStats(points) {
  if (!Array.isArray(points) || points.length < 12) return null;
  const returns = [];
  let peak = Number(points[0]?.v) || 0;
  let maxDrawdown = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = Number(points[i - 1]?.v);
    const cur = Number(points[i]?.v);
    if (prev > 0 && cur > 0) returns.push(cur / prev - 1);
    if (cur > peak) peak = cur;
    if (peak > 0 && cur > 0) maxDrawdown = Math.max(maxDrawdown, (peak - cur) / peak);
  }
  const weekly = stdDev(returns);
  if (weekly == null) return null;
  return {
    vol: Number((weekly * Math.sqrt(52) * 100).toFixed(2)),
    maxDrawdown: Number((maxDrawdown * 100).toFixed(2)),
  };
}

export function scoreFund(fund, navPoints) {
  if (!fund) return null;
  const reward = finite(fund.xirr?.[4])
    ? fund.xirr[4]
    : finite(fund.xirr?.[5])
      ? fund.xirr[5]
      : finite(fund.xirr?.[3])
        ? fund.xirr[3]
        : null;
  const rewardHorizon = finite(fund.xirr?.[4])
    ? "3Y"
    : finite(fund.xirr?.[5])
      ? "5Y"
      : finite(fund.xirr?.[3])
        ? "1Y"
        : null;
  if (reward == null) return null;

  const nav = navRiskStats(navPoints);
  let risk;
  let riskSource;
  if (nav) {
    risk = Math.max(3, nav.vol * 0.65 + nav.maxDrawdown * 0.35);
    riskSource = "nav";
  } else {
    const swings = [fund.abs?.[0], fund.abs?.[1], fund.abs?.[2], fund.xirr?.[3]].filter(finite);
    const swing = stdDev(swings) ?? 0;
    const downsideInputs = [fund.xirr?.[3], fund.abs?.[3], fund.abs?.[2]].filter(finite);
    const downside = downsideInputs.length ? Math.abs(Math.min(0, ...downsideInputs)) : 0;
    risk = Math.max(3, categoryRisk(fund.cat) * 0.7 + swing * 0.2 + downside * 0.1);
    riskSource = "proxy";
  }

  return {
    reward: Number(reward.toFixed(2)),
    rewardHorizon,
    risk: Number(risk.toFixed(2)),
    ratio: Number((reward / risk).toFixed(3)),
    riskSource,
    maxDrawdown: nav?.maxDrawdown ?? null,
    xirr1Y: finite(fund.xirr?.[3]) ? fund.xirr[3] : null,
    xirr3Y: finite(fund.xirr?.[4]) ? fund.xirr[4] : null,
    xirr5Y: finite(fund.xirr?.[5]) ? fund.xirr[5] : null,
    cagr1Y: finite(fund.cagr?.[3]) ? fund.cagr[3] : null,
    cagr3Y: finite(fund.cagr?.[4]) ? fund.cagr[4] : null,
    abs1Y: finite(fund.abs?.[3]) ? fund.abs[3] : null,
  };
}

/** Lumpsum risk-to-reward below this is treated as weak. */
export const WEAK_RISK_REWARD = 0.5;

export function lumpsumRiskReward(fund, navPoints) {
  const score = scoreFund(fund, navPoints);
  const metric = catalogCagr(fund, false);
  const ratio = lumpsumRatio(metric.cagr, score?.risk);
  return {
    score,
    cagr: metric.cagr,
    horizon: metric.horizon,
    ratio: finite(ratio) ? Number(ratio.toFixed(3)) : null,
  };
}

export function isNegativeValue(value) {
  return typeof value === "number" && Number.isFinite(value) && value < 0;
}

export function isWeakRiskReward(fund, navPoints) {
  if (!fund) return false;
  const { score, cagr, ratio } = lumpsumRiskReward(fund, navPoints);
  if (isNegativeValue(cagr) || cagr === 0) return true;
  if (isNegativeValue(score?.ratio) || score?.ratio === 0) return true;
  return finite(ratio) && ratio < WEAK_RISK_REWARD;
}

export function fundAlertTone({ fund, navPoints, lossValue } = {}) {
  return isNegativeValue(lossValue) || isWeakRiskReward(fund, navPoints);
}

/** Why a fund is drawn red: a negative selected return, weak lumpsum risk-to-reward, or both. */
export function fundAlertDetail({ fund, navPoints, lossValue, metricLabel, periodLabel } = {}) {
  const loss = isNegativeValue(lossValue);
  const weak = isWeakRiskReward(fund, navPoints);
  if (!loss && !weak) {
    return { alert: false, loss: false, weak: false, reason: null, ratio: null, risk: null, cagr: null, horizon: null };
  }

  const { score, cagr, horizon, ratio } = lumpsumRiskReward(fund, navPoints);
  const parts = [];
  if (loss) {
    const label = [periodLabel, metricLabel].filter(Boolean).join(" ");
    const lossText = finite(lossValue) ? `${lossValue > 0 ? "+" : ""}${lossValue.toFixed(2)}%` : "—";
    parts.push(`${label || "Selected return"} ${lossText}`);
  }
  if (weak) {
    if (isNegativeValue(cagr) || cagr === 0) {
      const cagrText = finite(cagr) ? `${cagr > 0 ? "+" : ""}${cagr.toFixed(2)}%` : "—";
      parts.push(`${horizon || "Lumpsum"} CAGR ${cagrText}`);
    } else if (isNegativeValue(score?.ratio) || score?.ratio === 0) {
      parts.push(`SIP risk-to-reward ${score.ratio.toFixed(3)}`);
    } else if (finite(ratio) && finite(score?.risk) && finite(cagr)) {
      parts.push(
        `risk-to-reward ${ratio.toFixed(3)} · ${horizon || "3Y"} CAGR ${cagr.toFixed(1)}% / risk ${score.risk.toFixed(2)}`
      );
    } else {
      parts.push(`risk-to-reward below ${WEAK_RISK_REWARD.toFixed(2)}`);
    }
  }

  return {
    alert: true,
    loss,
    weak,
    reason: parts.join(" · "),
    ratio,
    risk: finite(score?.risk) ? score.risk : null,
    cagr,
    horizon,
  };
}

function categoryMedianMetric(funds, getter) {
  const buckets = new Map();
  for (const fund of funds || []) {
    if (fund.ip !== "Direct" && fund.ip !== "ETF") continue;
    if (fund.pt !== "Growth") continue;
    const value = getter(fund);
    if (!finite(value) || !fund.cat) continue;
    if (!buckets.has(fund.cat)) buckets.set(fund.cat, []);
    buckets.get(fund.cat).push(value);
  }
  const medians = new Map();
  for (const [category, values] of buckets) {
    medians.set(category, median(values));
  }
  return medians;
}

export function categoryMedianSipXirr3Y(funds) {
  return categoryMedianMetric(funds, (fund) => fund.xirr?.[4]);
}

export function categoryMedianCagr3Y(funds) {
  return categoryMedianMetric(funds, (fund) => fund.cagr?.[4]);
}

export function findNavSeries(navSeries, fundOrName) {
  if (!navSeries || !fundOrName) return null;
  if (typeof fundOrName === "object") {
    const code = fundOrName.id != null ? String(fundOrName.id) : "";
    if (code && Array.isArray(navSeries[code])) return navSeries[code];
    return findNavSeries(navSeries, fundOrName.name);
  }
  if (Array.isArray(navSeries[fundOrName])) return navSeries[fundOrName];
  const needle = String(fundOrName).toLowerCase();
  const key = Object.keys(navSeries).find((name) => name.toLowerCase() === needle);
  return key ? navSeries[key] : null;
}

function signedPct(value) {
  if (!finite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function recoveryNeededPct(returnPct) {
  if (!finite(returnPct) || returnPct >= 0) return 0;
  return ((1 / (1 + returnPct / 100) - 1) * 100);
}

function yearsToRecover(returnPct, cagr) {
  if (!finite(returnPct) || returnPct >= 0) return 0;
  if (!finite(cagr) || cagr <= 0) return null;
  const multiple = 1 / (1 + returnPct / 100);
  return Math.log(multiple) / Math.log(1 + cagr / 100);
}

function yearsLabel(years) {
  if (!finite(years)) return null;
  if (years < 0.15) return "under 2 months";
  if (years < 1) return `${Math.max(1, Math.round(years * 12))} months`;
  return `${years.toFixed(1)} years`;
}

function holdingCagr(row, score) {
  const fund = row.matchedFund;
  if (finite(fund?.cagr?.[4])) return { cagr: fund.cagr[4], horizon: "3Y" };
  if (finite(score?.cagr3Y)) return { cagr: score.cagr3Y, horizon: "3Y" };
  if (finite(fund?.cagr?.[3])) return { cagr: fund.cagr[3], horizon: "1Y" };
  if (finite(score?.cagr1Y)) return { cagr: score.cagr1Y, horizon: "1Y" };
  return { cagr: null, horizon: null };
}

function switchLabel(target) {
  if (!target) return null;
  const where = target.source === "held" ? "already held" : "same segment";
  const rr = finite(target.ratio) ? `, risk-to-reward ${target.ratio.toFixed(2)}` : "";
  return `${target.name} (${where}, ${target.horizon} CAGR ${signedPct(target.cagr)}${rr})`;
}

export function exitPlanForHolding(row, score, switchTargets) {
  const locked = isElssCategory(row.category);
  const { cagr, horizon } = holdingCagr(row, score);
  const cagr1Y = finite(row.matchedFund?.cagr?.[3])
    ? row.matchedFund.cagr[3]
    : score?.cagr1Y ?? score?.abs1Y ?? null;
  const target = switchTargets?.best || null;
  const targetCagr = target?.cagr ?? null;
  const currentRatio = switchTargets?.currentRatio ?? lumpsumRatio(cagr, score?.risk);
  const lag = finite(cagr) && finite(targetCagr) ? targetCagr - cagr : 0;
  const ratioLag =
    finite(currentRatio) && finite(target?.ratio) ? target.ratio - currentRatio : 0;
  const recoveryPct = recoveryNeededPct(row.returnPct);
  const yearsSelf = yearsToRecover(row.returnPct, cagr);
  const yearsPeer = yearsToRecover(row.returnPct, targetCagr);
  let extraYears = 0;
  if (finite(yearsSelf) && finite(yearsPeer)) extraYears = yearsSelf - yearsPeer;
  else if (yearsSelf == null && finite(targetCagr) && targetCagr > 0) extraYears = RECOVERY_LAG_YEARS;
  const weakRecovery = yearsSelf == null || extraYears >= RECOVERY_LAG_YEARS;
  const weakVsPeers =
    (finite(cagr) && finite(targetCagr) && lag >= CAGR_LAG_POINTS) ||
    (finite(currentRatio) && finite(target?.ratio) && target.ratio >= currentRatio * RATIO_EDGE);
  const recentWeak = finite(cagr1Y) && cagr1Y < 0;
  const deepLoss = row.returnPct <= -8;
  const facts = {
    invested: row.invested,
    value: row.value,
    gain: row.gain,
    returnPct: row.returnPct,
    category: row.category,
    cagr,
    cagrHorizon: horizon,
    cagr1Y,
    peerMedian: targetCagr,
    switchHeld: switchTargets?.held || null,
    switchSegment: switchTargets?.segment || null,
    switchBest: target,
    concentrationSkip: switchTargets?.concentrationSkip || null,
    currentRatio: finite(currentRatio) ? Number(currentRatio.toFixed(3)) : null,
    lag: finite(cagr) && finite(targetCagr) ? Number(lag.toFixed(2)) : null,
    ratioLag: finite(ratioLag) ? Number(ratioLag.toFixed(3)) : null,
    recoveryPct: Number(recoveryPct.toFixed(2)),
    yearsSelf: finite(yearsSelf) ? Number(yearsSelf.toFixed(2)) : null,
    yearsPeer: finite(yearsPeer) ? Number(yearsPeer.toFixed(2)) : null,
    extraYears: finite(extraYears) ? Number(extraYears.toFixed(2)) : null,
  };

  if (locked) {
    return {
      action: "Check lock-in",
      reason:
        "ELSS units stay locked for 3 years from each purchase, so this loss cannot be treated as a free exit.",
      nextStep: "Check the purchase dates first. A sale is only possible for units that have completed the lock-in.",
      summary: "ELSS stays locked 3 years from each purchase. Check dates before selling.",
      facts,
    };
  }
  if (!row.matchedFund && !score) {
    return {
      action: "Review",
      reason: "This holding could not be matched to the fund catalog, so no recovery or switch call is made.",
      nextStep: "Open the fund details if a catalog match exists, or review the statement name manually.",
      summary: "Could not match this holding. Review the fund manually.",
      facts,
    };
  }
  if ((weakRecovery || weakVsPeers) && (recentWeak || deepLoss)) {
    const drivers = [];
    if (finite(recoveryPct) && recoveryPct > 0) {
      drivers.push(`NAV must rise ${signedPct(recoveryPct).replace("+", "")} to recover cost`);
    }
    if (yearsSelf == null) {
      drivers.push(
        finite(cagr)
          ? `${horizon} lumpsum CAGR is ${signedPct(cagr)}, so the loss is not recovering at the fund's own pace`
          : "there is no lumpsum CAGR to estimate recovery"
      );
    } else if (extraYears >= RECOVERY_LAG_YEARS && target) {
      drivers.push(
        `recovery would take about ${yearsLabel(yearsSelf)} here versus ${yearsLabel(yearsPeer)} in ${target.name}`
      );
    }
    if (target && (lag >= CAGR_LAG_POINTS || ratioLag > 0)) {
      drivers.push(
        `${horizon} lumpsum risk-to-reward ${finite(currentRatio) ? currentRatio.toFixed(2) : "—"} is behind ${switchLabel(target)}`
      );
    }
    if (switchTargets?.concentrationSkip) {
      drivers.push(
        `${switchTargets.concentrationSkip.name} was not used because ${switchTargets.concentrationSkip.note}`
      );
    }
    if (recentWeak) drivers.push(`1Y lumpsum return is also negative at ${signedPct(cagr1Y)}`);
    if (deepLoss) drivers.push(`the holding is down ${Math.abs(row.returnPct).toFixed(1)}% from cost`);
    const shortBits = [];
    if (recoveryPct > 0) shortBits.push(`need ${signedPct(recoveryPct).replace("+", "")} to recover`);
    if (yearsSelf == null) shortBits.push(`${horizon || "long-term"} CAGR is not recovering the loss`);
    else if (extraYears >= RECOVERY_LAG_YEARS && target) {
      shortBits.push(`${yearsLabel(yearsSelf)} to recover vs ${yearsLabel(yearsPeer)} in ${target.name}`);
    }
    if (target) shortBits.push(`switch: ${switchLabel(target)}`);
    if (switchTargets?.concentrationSkip) {
      shortBits.push(`skipped ${switchTargets.concentrationSkip.name} for concentration`);
    }
    if (recentWeak) shortBits.push(`1Y CAGR ${signedPct(cagr1Y)}`);
    return {
      action: "Exit candidate",
      reason: `${drivers.join("; ")}. The same capital has a better lumpsum risk-to-reward in ${target ? switchLabel(target) : "a fund you already hold or a same-segment fund"}.`,
      nextStep: target
        ? `Consider redeeming after checking exit load, tax, and holding period, then move the proceeds to ${target.name}.`
        : "Consider redeeming after checking exit load, tax, and holding period, then reinvest in a stronger fund you already hold or a same-segment fund.",
      summary: `${shortBits.join(" · ")}. Check exit load, tax, and holding period before switching.`,
      facts,
    };
  }
  if (finite(cagr) && (!target || (cagr >= targetCagr && (!finite(currentRatio) || !finite(target.ratio) || currentRatio >= target.ratio)))) {
    return {
      action: "Hold",
      reason: target
        ? `${horizon} lumpsum CAGR ${signedPct(cagr)} is at or above ${switchLabel(target)}. Recovering ${signedPct(recoveryPct).replace("+", "")} is not clearly faster after a switch.`
        : `${horizon} lumpsum CAGR ${signedPct(cagr)} has no stronger same-segment or already-held alternative. Recovering ${signedPct(recoveryPct).replace("+", "")} looks reasonable by staying.`,
      nextStep: "Keep the holding unless you need the cash. A sale would lock in the current loss.",
      summary: `Need ${signedPct(recoveryPct).replace("+", "")} to recover. ${horizon} CAGR ${signedPct(cagr)} is still competitive versus funds you hold or a new same-segment fund.`,
      facts,
    };
  }

  const watchBits = [];
  if (recoveryPct > 0) watchBits.push(`NAV must rise ${signedPct(recoveryPct).replace("+", "")} to recover cost`);
  if (finite(yearsSelf)) {
    watchBits.push(`at the current ${horizon} lumpsum CAGR that is about ${yearsLabel(yearsSelf)}`);
  } else if (finite(cagr)) {
    watchBits.push(`${horizon} lumpsum CAGR is ${signedPct(cagr)}`);
  }
  if (target && finite(cagr)) {
    if (lag >= CAGR_LAG_POINTS) {
      watchBits.push(`${horizon} CAGR ${signedPct(cagr)} is ${lag.toFixed(1)} points behind ${switchLabel(target)}`);
    } else if (lag > 0) {
      watchBits.push(`${horizon} CAGR ${signedPct(cagr)} is only ${lag.toFixed(1)} points behind ${switchLabel(target)}`);
    } else {
      watchBits.push(`${horizon} CAGR ${signedPct(cagr)} is not behind ${switchLabel(target)}`);
    }
  }
  if (switchTargets?.held && switchTargets?.segment && switchTargets.held.name !== switchTargets.segment.name) {
    watchBits.push(`already held alternative: ${switchLabel(switchTargets.held)}`);
    watchBits.push(`same-segment alternative: ${switchLabel(switchTargets.segment)}`);
  }
  if (finite(cagr1Y)) watchBits.push(`1Y lumpsum return is ${signedPct(cagr1Y)}`);
  const whyWatch =
    lag >= CAGR_LAG_POINTS && !recentWeak && !deepLoss
      ? "It stays on Watch because recovery is still short and the 1Y lumpsum return is positive."
      : "Switching is not clearly faster than waiting for this holding to recover.";
  const watchShort = [];
  if (recoveryPct > 0) watchShort.push(`need ${signedPct(recoveryPct).replace("+", "")} to recover`);
  if (finite(yearsSelf)) watchShort.push(`about ${yearsLabel(yearsSelf)} at ${horizon} CAGR`);
  if (switchTargets?.held) {
    watchShort.push(
      `held ${switchTargets.held.name} R/R ${switchTargets.held.ratio?.toFixed(2) ?? "—"}`
    );
  }
  if (switchTargets?.segment && switchTargets.segment.name !== switchTargets.held?.name) {
    watchShort.push(
      `same segment ${switchTargets.segment.name} R/R ${switchTargets.segment.ratio?.toFixed(2) ?? "—"}`
    );
  } else if (target && !switchTargets?.held) {
    watchShort.push(`vs ${target.name} R/R ${target.ratio?.toFixed(2) ?? "—"}`);
  }
  if (switchTargets?.concentrationSkip) {
    watchShort.push(`skipped ${switchTargets.concentrationSkip.name} for concentration`);
  }
  else if (finite(cagr) && lag > 0) watchShort.push(`${lag.toFixed(1)} pts behind the switch option`);
  if (finite(cagr1Y)) watchShort.push(`1Y CAGR ${signedPct(cagr1Y)}`);
  return {
    action: "Watch",
    reason: `${watchBits.join(". ")}. ${whyWatch}`,
    nextStep: "Recheck after the next statement unless you need the cash. A switch only helps if another fund can recover and compound faster after costs.",
    summary: `${watchShort.join(" · ")}. Recovery is still plausible; switch only if another fund is clearly faster.`,
    facts,
  };
}

const EXIT_ORDER = {
  "Exit candidate": 0,
  Watch: 1,
  "Check lock-in": 2,
  Hold: 3,
  Review: 4,
};

export function rankExitPriority(a, b) {
  const actionDelta = (EXIT_ORDER[a.action] ?? 9) - (EXIT_ORDER[b.action] ?? 9);
  if (actionDelta !== 0) return actionDelta;
  return a.gain - b.gain;
}
