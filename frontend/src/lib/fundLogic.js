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
