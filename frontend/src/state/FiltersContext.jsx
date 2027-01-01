import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { PERIODS, catalogMatchScore } from "../lib/fundLogic";
import { normalizeRankHistory } from "../lib/rankHistory";
import { useSessionState } from "../lib/useSessionState";
import { useAuth } from "./AuthContext";

const FiltersContext = createContext(null);
const THEME_KEY = "imf_theme_v1";

export function FiltersProvider({ children }) {
  const { watchlist, toggleWatchlistFund, clearWatchlist } = useAuth();

  const [manifest, setManifest] = useState(null);
  const [funds, setFunds] = useState([]);
  const [rankHistory, setRankHistory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Tableau Parameters (default: 1 Year, SIP XIRR)
  const [periodIndex, setPeriodIndex] = useSessionState("imf_filters_period", 3);
  const [metricKey, setMetricKey] = useSessionState("imf_filters_metric", "xirr");

  // Global Filters (matching Tableau defaults: Direct+ETF, Growth, Age >= 7 months)
  const [investmentPlans, setInvestmentPlans] = useSessionState("imf_filters_plans", ["Direct", "ETF"]);
  const [planTypes, setPlanTypes] = useSessionState("imf_filters_plan_types", ["Growth"]);
  const [minAgeMonths, setMinAgeMonths] = useSessionState("imf_filters_min_age", 7);
  const [searchQuery, setSearchQuery] = useSessionState("imf_filters_search", "");
  const [selectedFund, setSelectedFund] = useState(null);

  // Theme (Light default, persisted)
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem(THEME_KEY) || "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* ignore storage errors */
    }
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    async function loadData() {
      try {
        setLoading(true);
        const [mRes, fRes, rRes] = await Promise.all([
          fetch("./data/manifest.json"),
          fetch("./data/funds.json"),
          fetch("./data/invested_rank_history.json"),
        ]);
        if (!mRes.ok || !fRes.ok || !rRes.ok) {
          throw new Error("Failed to load static Parquet-derived JSON payloads.");
        }
        const [mData, fData, rData] = await Promise.all([
          mRes.json(),
          fRes.json(),
          rRes.json(),
        ]);
        if (cancelled) return;
        setManifest(mData);
        setFunds(fData);
        setRankHistory(normalizeRankHistory(rData, fData));
      } catch (err) {
        if (!cancelled) setError(err.message || "Error loading dashboard data");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadData();
    return () => {
      cancelled = true;
    };
  }, []);

  // Watchlist is tied strictly to the signed-in Gmail user (empty when signed out)
  const investedSet = useMemo(() => new Set(watchlist || []), [watchlist]);

  const filteredFunds = useMemo(() => {
    const ipSet = new Set(investmentPlans);
    const ptSet = new Set(planTypes);
    const q = searchQuery.trim().toLowerCase();
    const visible = funds.filter((f) => {
      const invested = investedSet.has(f.name);
      // Keep portfolio funds visible even when the catalog labels an ETF as
      // Regular/Others, which the default Direct + Growth filters would hide.
      if (!invested && ipSet.size > 0 && !ipSet.has(f.ip)) return false;
      if (!invested && ptSet.size > 0 && !ptSet.has(f.pt)) return false;
      if (!invested && minAgeMonths > 0 && (f.ageM === null || f.ageM < minAgeMonths)) {
        return false;
      }
      if (
        q &&
        !f.name.toLowerCase().includes(q) &&
        !f.fh.toLowerCase().includes(q) &&
        !f.cat.toLowerCase().includes(q) &&
        !f.id.includes(q)
      ) {
        return false;
      }
      return true;
    });

    // Invested names bypass plan filters, so keep only the preferred Direct Growth twin.
    const preferredInvested = new Map();
    for (const fund of visible) {
      if (!investedSet.has(fund.name)) continue;
      const prev = preferredInvested.get(fund.name);
      if (!prev || catalogMatchScore(fund) < catalogMatchScore(prev)) {
        preferredInvested.set(fund.name, fund);
      }
    }
    return visible.filter((fund) => {
      if (!investedSet.has(fund.name)) return true;
      return preferredInvested.get(fund.name)?.id === fund.id;
    });
  }, [funds, investmentPlans, planTypes, minAgeMonths, searchQuery, investedSet]);

  const value = {
    manifest,
    funds,
    filteredFunds,
    rankHistory,
    loading,
    error,
    periodIndex,
    setPeriodIndex,
    periodLabel: PERIODS[periodIndex],
    metricKey,
    setMetricKey,
    investmentPlans,
    setInvestmentPlans,
    planTypes,
    setPlanTypes,
    minAgeMonths,
    setMinAgeMonths,
    searchQuery,
    setSearchQuery,
    investedSet,
    toggleInvested: toggleWatchlistFund,
    clearWatchlist,
    selectedFund,
    setSelectedFund,
    theme,
    toggleTheme: () => setTheme((t) => (t === "light" ? "dark" : "light")),
  };

  return <FiltersContext.Provider value={value}>{children}</FiltersContext.Provider>;
}

export function useFilters() {
  const ctx = useContext(FiltersContext);
  if (!ctx) throw new Error("useFilters must be used inside FiltersProvider");
  return ctx;
}
