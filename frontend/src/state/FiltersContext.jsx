import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { PERIODS } from "../lib/fundLogic";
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
  const [periodIndex, setPeriodIndex] = useState(3);
  const [metricKey, setMetricKey] = useState("xirr");

  // Global Filters (matching Tableau defaults: Direct+ETF, Growth, Age >= 7 months)
  const [investmentPlans, setInvestmentPlans] = useState(["Direct", "ETF"]);
  const [planTypes, setPlanTypes] = useState(["Growth"]);
  const [minAgeMonths, setMinAgeMonths] = useState(7);
  const [searchQuery, setSearchQuery] = useState("");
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
        setRankHistory(rData);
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
    return funds.filter((f) => {
      if (ipSet.size > 0 && !ipSet.has(f.ip)) return false;
      if (ptSet.size > 0 && !ptSet.has(f.pt)) return false;
      if (minAgeMonths > 0 && (f.ageM === null || f.ageM < minAgeMonths)) {
        if (!investedSet.has(f.name)) return false;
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
