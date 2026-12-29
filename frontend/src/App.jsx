import React from "react";
import { HashRouter, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Sun, Moon, RefreshCw, LogOut, LogIn, Save } from "lucide-react";
import { AuthProvider, useAuth } from "./state/AuthContext";
import { FiltersProvider, useFilters } from "./state/FiltersContext";
import { CasProvider } from "./state/CasContext";
import FilterBar from "./components/FilterBar";
import FundDetailModal from "./components/FundDetailModal";
import LeadersPage from "./pages/LeadersPage";
import DetailsPage from "./pages/DetailsPage";
import RankChartPage from "./pages/RankChartPage";
import CasInsightsPage from "./pages/CasInsightsPage";

function Shell() {
  const location = useLocation();
  const isCasPage = location.pathname === "/cas-insights";
  const { manifest, loading, error, theme, toggleTheme } = useFilters();
  const {
    user,
    authLoading,
    authError,
    hasUnsavedChanges,
    saving,
    saveWatchlist,
    signInWithGoogle,
    logout,
  } = useAuth();

  return (
    <div className="app-shell">
      <header className="top-nav">
        <div className="top-nav-inner">
          <div className="brand">
            <span className="brand-dot" />
            Indian MF Analytics
          </div>

          <nav className="nav-tabs">
            <NavLink
              to="/leaders"
              className={({ isActive }) => `nav-tab ${isActive ? "active" : ""}`}
            >
              Leaders
            </NavLink>
            <NavLink
              to="/details"
              className={({ isActive }) => `nav-tab ${isActive ? "active" : ""}`}
            >
              Screener
            </NavLink>
            <NavLink
              to="/rank-chart"
              className={({ isActive }) => `nav-tab ${isActive ? "active" : ""}`}
            >
              Portfolio
            </NavLink>
            <NavLink
              to="/cas-insights"
              className={({ isActive }) => `nav-tab ${isActive ? "active" : ""}`}
            >
              CAS Insights
            </NavLink>
          </nav>

          <div className="nav-right">
            {manifest?.latest_nav_date && (
              <span className="live-date" title={`Synced UTC: ${manifest.updated_at_utc}`}>
                NAV <strong>{manifest.latest_nav_date}</strong>
              </span>
            )}

            {!authLoading &&
              (user ? (
                <>
                  {hasUnsavedChanges && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={saving}
                      onClick={() => saveWatchlist()}
                    >
                      <Save size={13} /> {saving ? "Saving..." : "Save Watchlist"}
                    </button>
                  )}
                  <div className="user-pill">
                    {user.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt={user.displayName || "User"}
                        className="user-avatar"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span className="user-avatar-fallback">
                        {(user.email || "U")[0].toUpperCase()}
                      </span>
                    )}
                    <span className="user-name" title={user.email || ""}>
                      {user.displayName?.split(" ")[0] || user.email}
                    </span>
                    <button
                      type="button"
                      className="user-logout-btn"
                      onClick={logout}
                      title="Sign out"
                      aria-label="Sign out"
                    >
                      <LogOut size={13} />
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => signInWithGoogle()}
                >
                  <LogIn size={13} />{" "}
                  {hasUnsavedChanges ? "Sign in & Save" : "Sign in with Google"}
                </button>
              ))}

            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              title={`Switch to ${theme === "light" ? "Dark" : "Light"} mode`}
            >
              {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
            </button>
          </div>
        </div>
      </header>

      <main className="main-content">
        {authError && (
          <div className="auth-banner">
            <span>{authError}</span>
          </div>
        )}

        {!isCasPage && <FilterBar />}

        {loading ? (
          <div className="surface center-state">
            <RefreshCw size={18} className="spin" />
            <span>Loading mutual fund analytics...</span>
          </div>
        ) : error ? (
          <div className="surface center-state neg">
            <span>{error}</span>
          </div>
        ) : (
          <Routes>
            <Route path="/" element={<Navigate to="/leaders" replace />} />
            <Route path="/leaders" element={<LeadersPage />} />
            <Route path="/details" element={<DetailsPage />} />
            <Route path="/rank-chart" element={<RankChartPage />} />
            <Route path="/cas-insights" element={<CasInsightsPage />} />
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
      <AuthProvider>
        <FiltersProvider>
          <CasProvider>
            <Shell />
          </CasProvider>
        </FiltersProvider>
      </AuthProvider>
    </HashRouter>
  );
}
