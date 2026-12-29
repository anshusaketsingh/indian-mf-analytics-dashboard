import React from "react";
import { HashRouter, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { Award, Table2, TrendingUp, Sun, Moon, RefreshCw } from "lucide-react";
import { FiltersProvider, useFilters } from "./state/FiltersContext";
import FilterBar from "./components/FilterBar";
import FundDetailModal from "./components/FundDetailModal";
import LeadersPage from "./pages/LeadersPage";
import DetailsPage from "./pages/DetailsPage";
import RankChartPage from "./pages/RankChartPage";

function Shell() {
  const { manifest, loading, error, theme, toggleTheme } = useFilters();

  return (
    <div className="app-shell">
      <header className="top-nav">
        <div className="brand">
          <div className="brand-dot" />
          <div>
            <h1>Indian Mutual Fund Tracker</h1>
            <span className="brand-sub">
              DuckDB + Parquet • Live GitHub Actions Pipeline
            </span>
          </div>
        </div>

        <nav className="nav-tabs">
          <NavLink to="/leaders" className={({ isActive }) => `nav-tab ${isActive ? "active" : ""}`}>
            <Award size={15} /> Mutual Funds Leaders
          </NavLink>
          <NavLink to="/details" className={({ isActive }) => `nav-tab ${isActive ? "active" : ""}`}>
            <Table2 size={15} /> Mutual Fund Returns
          </NavLink>
          <NavLink to="/rank-chart" className={({ isActive }) => `nav-tab ${isActive ? "active" : ""}`}>
            <TrendingUp size={15} /> Invested Rank Chart
          </NavLink>
        </nav>

        <div className="nav-right">
          {manifest?.latest_nav_date && (
            <div className="live-pill" title={`Synced UTC: ${manifest.updated_at_utc}`}>
              <span className="pulse-dot" />
              NAV: <strong>{manifest.latest_nav_date}</strong>
            </div>
          )}
          <button
            type="button"
            className="icon-btn theme-btn"
            onClick={toggleTheme}
            title={`Switch to ${theme === "light" ? "Dark" : "Light"} mode`}
          >
            {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
          </button>
        </div>
      </header>

      <main className="main-content">
        <FilterBar />

        {loading ? (
          <div className="card loading-box">
            <RefreshCw size={22} className="spin" />
            <span>Loading Mutual Fund Parquet analytics...</span>
          </div>
        ) : error ? (
          <div className="card error-box">
            <strong>Failed to load dashboard data:</strong> {error}
          </div>
        ) : (
          <Routes>
            <Route path="/" element={<Navigate to="/leaders" replace />} />
            <Route path="/leaders" element={<LeadersPage />} />
            <Route path="/details" element={<DetailsPage />} />
            <Route path="/rank-chart" element={<RankChartPage />} />
            <Route path="*" element={<Navigate to="/leaders" replace />} />
          </Routes>
        )}
      </main>

      <FundDetailModal />
    </div>
  );
}

export default function App() {
  return (
    <HashRouter>
      <FiltersProvider>
        <Shell />
      </FiltersProvider>
    </HashRouter>
  );
}
