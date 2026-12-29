import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { PERIODS } from "../lib/fundLogic";

const FiltersContext = createContext(null);

const WATCHLIST_KEY = "imf_invested_watchlist_v1";
const THEME_KEY = "imf_theme_v1";

export function FiltersProvider({ children }) {
  const [manifest, setManifest] = useState(null);
  const [funds, setFunds] = useState([]);
  const [rankHistory, setRankHistory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Tableau Parameters (default: 1 Year, SIP XIRR)
  const [periodIndex, setPeriodIndex] = useState(3); // "1 Year"
  const [metricKey, setMetricKey] = useState("xirr"); // "SIP XIRR"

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

  // Customizable Invested Watchlist (initialized from Tableau's 14 funds)
  const [investedList, setInvestedList] = useState(null);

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

        let saved = null;
        try {
          const raw = localStorage.getItem(WATCHLIST_KEY);
          if (raw) saved = JSON.parse(raw);
        } catch {
          saved = null;
        }
        setInvestedList(
          Array.isArray(saved) && saved.length > 0
            ? saved
            : mData.default_invested_funds || []
        );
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

  const investedSet = useMemo(() => new Set(investedList || []), [investedList]);

  const toggleInvested = (fundName) => {
    setInvestedList((prev) => {
      const next = new Set(prev || []);
      if (next.has(fundName)) next.delete(fundName);
      else next.add(fundName);
      const arr = Array.from(next).sort();
      try {
        localStorage.setItem(WATCHLIST_KEY, JSON.stringify(arr));
      } catch {
        /* ignore */
      }
      return arr;
    });
  };

  const resetInvestedToDefault = () => {
    const defaults = manifest?.default_invested_funds || [];
    setInvestedList(defaults);
    try {
      localStorage.removeItem(WATCHLIST_KEY);
    } catch {
      /* ignore */
    }
  };

  const filteredFunds = useMemo(() => {
    const ipSet = new Set(investmentPlans);
    const ptSet = new Set(planTypes);
    const q = searchQuery.trim().toLowerCase();
    return funds.filter((f) => {
      if (ipSet.size > 0 && !ipSet.has(f.ip)) return false;
      if (ptSet.size > 0 && !ptSet.has(f.pt)) return false;
      if (minAgeMonths > 0 && (f.ageM === null || f.ageM < minAgeMonths)) {
        // Keep invested funds visible even if age is missing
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
    toggleInvested,
    resetInvestedToDefault,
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
