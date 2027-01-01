import { catalogMatchScore } from "./fundLogic";

function expandCompactHistory(raw) {
  const months = Array.isArray(raw?.months) ? raw.months : [];
  const navSeries = {};
  const rankSeries = {};

  for (const [code, item] of Object.entries(raw?.series || {})) {
    const nav = Array.isArray(item?.nav) ? item.nav : [];
    navSeries[code] = nav
      .filter((point) => Array.isArray(point) && point.length >= 2)
      .map(([d, v]) => ({ d, v }));

    const mom = Array.isArray(item?.mom) ? item.mom : [];
    rankSeries[code] = months
      .map((month, idx) => ({
        month,
        momPct: typeof mom[idx] === "number" && Number.isFinite(mom[idx]) ? mom[idx] : null,
      }))
      .filter((point) => point.momPct !== null);
  }

  return { months, navSeries, rankSeries };
}

function aliasPreferredNames(history, funds) {
  const bestByName = new Map();
  for (const fund of funds || []) {
    if (!fund?.name || !fund?.id) continue;
    const prev = bestByName.get(fund.name);
    if (!prev || catalogMatchScore(fund) < catalogMatchScore(prev)) {
      bestByName.set(fund.name, fund);
    }
  }

  for (const [name, fund] of bestByName) {
    const code = String(fund.id);
    if (history.navSeries[code] && !history.navSeries[name]) {
      history.navSeries[name] = history.navSeries[code];
    }
    if (history.rankSeries[code] && !history.rankSeries[name]) {
      history.rankSeries[name] = history.rankSeries[code];
    }
  }
  return history;
}

/** Accepts the compact all-fund history file or the older name-keyed payload. */
export function normalizeRankHistory(raw, funds) {
  if (!raw || typeof raw !== "object") return null;
  const history = raw.series ? expandCompactHistory(raw) : {
    months: raw.months || [],
    navSeries: raw.navSeries || {},
    rankSeries: raw.rankSeries || {},
  };
  return aliasPreferredNames(history, funds);
}
