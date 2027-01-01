/**
 * Pure analytical helpers inheriting exact Tableau workbook rules:
 *  - 8 Category Leaderboard buckets from `Mutual Funds Leaders`
 *  - Period x Metric value lookup
 *  - Ranking (`RANK(..., 'desc')`) & Visibility (`Rank <= 10 OR Invested`)
 *  - Invested Performance indicator (`▲` / `▼`)
 */

export const PERIODS = [
  "1 Month",
  "3 Months",
  "6 Months",
  "1 Year",
  "3 Years",
  "5 Years",
  "10 Years",
  "20 Years",
];

export const PERIOD_SHORT = ["1M", "3M", "6M", "1Y", "3Y", "5Y", "10Y", "20Y"];

export const METRICS = [
  { key: "abs", label: "Absolute Return" },
  { key: "cagr", label: "CAGR (Lumpsum)" },
  { key: "sip", label: "SIP Return" },
  { key: "xirr", label: "SIP XIRR" },
];

/** Lower is better. Direct Growth wins over a differently cased IDCW or Bonus twin. */
export function catalogMatchScore(fund) {
  const plan = fund?.ip;
  const type = fund?.pt;
  if (plan === "Direct" && type === "Growth") return 0;
  if (plan === "ETF" && (type === "Growth" || type === "Others")) return 1;
  if (plan === "Direct" && type === "Others") return 2;
  if (type === "Growth") return 3;
  if (plan === "Direct" || plan === "ETF") return 4;
  return 5;
}

export const LEADER_CATEGORIES = [
  {
    id: "large-cap",
    title: "Large Cap Funds",
    match: (cat) => cat === "Large Cap Fund",
  },
  {
    id: "large-mid-cap",
    title: "Large & Mid Cap Funds",
    match: (cat) => cat === "Large & Mid Cap Fund",
  },
  {
    id: "mid-cap",
    title: "Mid Cap Funds",
    match: (cat) => cat === "Mid Cap Fund",
  },
  {
    id: "small-cap",
    title: "Small Cap Funds",
    match: (cat) => cat === "Small Cap Fund",
  },
  {
    id: "flexi-cap",
    title: "Flexi Cap Funds",
    match: (cat) => cat === "Flexi Cap Fund",
  },
  {
    id: "index-etf",
    title: "Index & ETF Funds",
    match: (cat) =>
      [
        "Index Funds",
        "Gold ETF",
        "Other ETFs",
        "Other  ETFs",
        "FoF Domestic",
        "FoF Overseas",
      ].includes(cat),
  },
  {
    id: "thematic-contra",
    title: "Thematic & Contra Funds",
    match: (cat) =>
      cat === "Contra Fund" ||
      cat === "Sectoral/ Thematic" ||
      cat === "Sectoral/Thematic",
  },
  {
    id: "arbitrage",
    title: "Arbitrage Funds",
    match: (cat) => cat === "Arbitrage Fund",
  },
];

export function getMetricValue(fund, metricKey, periodIndex) {
  const arr = fund?.[metricKey];
  if (!Array.isArray(arr)) return null;
  const v = arr[periodIndex];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function formatPct(val, showSign = true) {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  const sign = showSign && val > 0 ? "+" : "";
  return `${sign}${val.toFixed(2)}%`;
}

export function formatNav(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })}`;
}

export function rankFunds(funds, metricKey, periodIndex, investedSet) {
  // Deduplicate by Mutual_Fund_Name keeping highest selected return (matching Tableau MAX() per fund name)
  const bestByName = new Map();
  for (const f of funds) {
    const val = getMetricValue(f, metricKey, periodIndex);
    const existing = bestByName.get(f.name);
    if (!existing) {
      bestByName.set(f.name, { fund: f, val });
    } else {
      const eVal = existing.val ?? -Infinity;
      const cVal = val ?? -Infinity;
      if (cVal > eVal) {
        bestByName.set(f.name, { fund: f, val });
      }
    }
  }

  const list = Array.from(bestByName.values()).map(({ fund, val }) => ({
    ...fund,
    selectedVal: val,
    isInvested: investedSet.has(fund.name),
  }));

  list.sort((a, b) => {
    const av = a.selectedVal ?? -50000;
    const bv = b.selectedVal ?? -50000;
    if (bv !== av) return bv - av;
    return a.name.localeCompare(b.name);
  });

  return list.map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
}

export function exportRowsToCsv(rows, metricLabel, filename = "mutual_funds_export.csv") {
  const headers = [
    "Rank",
    "Scheme Code",
    "Mutual Fund Name",
    "Invested",
    "Fund House",
    "Asset Class",
    "Fund Category",
    "Investment Plan",
    "Plan Type",
    "Fund Age",
    "Current NAV",
    ...PERIOD_SHORT.map((p) => `${p} ${metricLabel} (%)`),
  ];

  const escapeCsv = (v) => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    return s.includes(",") || s.includes('"') || s.includes("\n")
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const lines = [headers.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.rank,
        r.id,
        r.name,
        r.isInvested ? "Yes" : "No",
        r.fh,
        r.ac,
        r.cat,
        r.ip,
        r.pt,
        r.age,
        r.nav ?? "",
        ...(r.metricValues || []).map((v) => (v ?? "")),
      ]
        .map(escapeCsv)
        .join(",")
    );
  }

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const NOISE_WORDS = new Set([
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
]);

function normalizeFundKey(str) {
  return str
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function significantTokens(str) {
  return normalizeFundKey(str)
    .split(" ")
    .filter((t) => t.length > 0 && !NOISE_WORDS.has(t));
}

/**
 * Matches a pasted raw list of mutual fund names (newline or comma separated,
 * with optional numbering/bullets) against the unique DB fund catalog.
 */
export function matchPastedFunds(rawText, catalog) {
  const lines = rawText
    .split(/[\n,;]+/)
    .map((line) =>
      line
        .replace(/^\s*(?:\d+[\.\)\-:]\s*|[-*•★]\s*)/, "")
        .replace(/^["']|["']$/g, "")
        .trim()
    )
    .filter((line) => line.length >= 3);

  const exactMap = new Map();
  const normMap = new Map();
  for (const item of catalog) {
    const lower = item.name.toLowerCase().trim();
    const norm = normalizeFundKey(item.name);
    const prevExact = exactMap.get(lower);
    if (!prevExact || catalogMatchScore(item) < catalogMatchScore(prevExact)) {
      exactMap.set(lower, item);
    }
    const prevNorm = normMap.get(norm);
    if (!prevNorm || catalogMatchScore(item) < catalogMatchScore(prevNorm)) {
      normMap.set(norm, item);
    }
  }
  const indexed = Array.from(normMap.values()).map((item) => {
    const lower = item.name.toLowerCase().trim();
    const norm = normalizeFundKey(item.name);
    const tokens = significantTokens(item.name);
    return { item, lower, norm, tokens, tokenSet: new Set(tokens) };
  });

  const matched = [];
  const unmatched = [];
  const seenDbNames = new Set();

  for (const input of lines) {
    const lower = input.toLowerCase();
    const norm = normalizeFundKey(input);
    let hit = null;
    let matchType = "exact";

    if (exactMap.has(lower)) {
      hit = exactMap.get(lower);
      matchType = "exact";
    } else if (normMap.has(norm)) {
      hit = normMap.get(norm);
      matchType = "exact";
    } else {
      const qTokens = significantTokens(input);
      const qSet = new Set(qTokens);
      let bestScore = 0;
      let bestEntry = null;

      for (const entry of indexed) {
        // Containment bonus if normalized query is substring of DB name
        if (norm.length >= 6 && entry.norm.includes(norm)) {
          const score = 0.85 + (norm.length / Math.max(entry.norm.length, 1)) * 0.14;
          if (score > bestScore) {
            bestScore = score;
            bestEntry = entry;
          }
          continue;
        }

        if (qTokens.length === 0 || entry.tokens.length === 0) continue;
        let overlap = 0;
        for (const t of qSet) {
          if (entry.tokenSet.has(t)) overlap++;
        }
        if (overlap === 0) continue;

        const recall = overlap / qSet.size;
        const precision = overlap / entry.tokenSet.size;
        const f1 = (2 * recall * precision) / (recall + precision);
        if (recall >= 0.75 && f1 > bestScore) {
          bestScore = f1;
          bestEntry = entry;
        }
      }

      if (bestEntry && bestScore >= 0.68) {
        hit = bestEntry.item;
        matchType = "fuzzy";
      }
    }

    if (hit) {
      if (!seenDbNames.has(hit.name)) {
        seenDbNames.add(hit.name);
        matched.push({ input, dbName: hit.name, cat: hit.cat, matchType });
      }
    } else {
      unmatched.push(input);
    }
  }

  return { matched, unmatched };
}

