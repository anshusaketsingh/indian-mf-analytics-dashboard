import React, { useEffect, useState } from "react";
import { HashRouter, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Sun, Moon, RefreshCw, LogOut, LogIn, Save } from "lucide-react";
import { AuthProvider, useAuth } from "./state/AuthContext";
import { FiltersProvider, useFilters } from "./state/FiltersContext";
import { CasProvider, useCas } from "./state/CasContext";
import FilterBar from "./components/FilterBar";
import FundDetailModal from "./components/FundDetailModal";
import LeadersPage from "./pages/LeadersPage";
import DetailsPage from "./pages/DetailsPage";
import RankChartPage from "./pages/RankChartPage";
import CasInsightsPage from "./pages/CasInsightsPage";

function UserAvatar({ user }) {
  const photoURL = user?.photoURL || "";
  const fallback = (user?.email || user?.displayName || "U")[0].toUpperCase();
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(!photoURL);

  useEffect(() => {
    if (!photoURL) {
      setSrc("");
      setFailed(true);
      return undefined;
    }

    let cancelled = false;
    let objectUrl = "";
    setSrc("");
    setFailed(false);

    fetch(photoURL, {
      referrerPolicy: "no-referrer",
      cache: "reload",
      mode: "cors",
    })
      .then((response) => {
        if (!response.ok) throw new Error(`avatar ${response.status}`);
        return response.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        if (!blob.type.startsWith("image/")) throw new Error("avatar type");
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photoURL]);

  if (failed || !src) {
    return <span className="user-avatar-fallback">{fallback}</span>;
  }

  return (
    <img
      src={src}
      alt={user.displayName || "User"}
      className="user-avatar"
    />
  );
}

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
    signInAndSaveGuestSession,
    logout,
  } = useAuth();
  const { casData, cgsData } = useCas();
  const guestSessionUnsaved =
    !user && (hasUnsavedChanges || Boolean(casData) || Boolean(cgsData));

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
                    <UserAvatar user={user} />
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
                  onClick={() =>
                    guestSessionUnsaved ? signInAndSaveGuestSession() : signInWithGoogle()
                  }
                >
                  <LogIn size={13} />{" "}
                  {guestSessionUnsaved ? "Sign in & Save" : "Sign in with Google"}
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
        <aside className="site-disclaimer" role="note">
          <strong>Disclaimer.</strong> This dashboard is a personal pet project. Do not use it
          to take final investment decisions. We are not liable for any losses. Always talk to
          a financial expert before making any decision.
        </aside>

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

      <footer className="site-footer">
        This dashboard is a personal pet project and is not investment advice. We are not
        liable for any losses. Always consult a financial expert before taking any decision.
      </footer>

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
