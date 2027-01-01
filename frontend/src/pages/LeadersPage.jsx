import React, { useMemo, useState } from "react";
import { LogIn, Plus, Save, Check, Trash2 } from "lucide-react";
import { useAuth } from "../state/AuthContext";
import { useCas } from "../state/CasContext";
import { useFilters } from "../state/FiltersContext";
import LeaderboardCard from "../components/LeaderboardCard";
import ManageWatchlistModal from "../components/ManageWatchlistModal";
import {
  LEADER_CATEGORIES,
  METRICS,
  formatPct,
  rankFunds,
} from "../lib/fundLogic";

export default function LeadersPage() {
  const {
    user,
    signInWithGoogle,
    signInAndSaveGuestSession,
    hasUnsavedChanges,
    saving,
    saveMessage,
    saveWatchlist,
  } = useAuth();
  const { casData, cgsData } = useCas();
  const guestSessionUnsaved =
    !user && (hasUnsavedChanges || Boolean(casData) || Boolean(cgsData));
  const {
    manifest,
    filteredFunds,
    periodIndex,
    periodLabel,
    metricKey,
    investedSet,
    clearWatchlist,
  } = useFilters();

  const [manageOpen, setManageOpen] = useState(false);

  const metricLabel = METRICS.find((m) => m.key === metricKey)?.label || "SIP XIRR";

  const investedRows = useMemo(() => {
    if (investedSet.size === 0) return [];
    const onlyInvested = filteredFunds.filter((f) => investedSet.has(f.name));
    return rankFunds(onlyInvested, metricKey, periodIndex, investedSet);
  }, [filteredFunds, investedSet, metricKey, periodIndex]);

  const categoryBoards = useMemo(() => {
    return LEADER_CATEGORIES.map((cat) => {
      const subset = filteredFunds.filter((f) => cat.match(f.cat));
      const ranked = rankFunds(subset, metricKey, periodIndex, investedSet);
      const visible = ranked.filter((r) => r.rank <= 10 || r.isInvested);
      return {
        ...cat,
        totalInCategory: ranked.length,
        rows: visible,
        investedInTop10: ranked.filter((r) => r.isInvested && r.rank <= 10).length,
      };
    });
  }, [filteredFunds, metricKey, periodIndex, investedSet]);

  const totalInvestedInTop10 = useMemo(
    () => categoryBoards.reduce((acc, b) => acc + b.investedInTop10, 0),
    [categoryBoards]
  );

  const avgInvestedReturn = useMemo(() => {
    const vals = investedRows
      .map((r) => r.selectedVal)
      .filter((v) => v !== null && v !== undefined);
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }, [investedRows]);

  const bestInvested = investedRows[0] || null;

  return (
    <div className="page-stack">
      {/* Minimal Border-Divided Stat Strip */}
      <section className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Active Schemes</span>
          <span className="stat-value">{filteredFunds.length.toLocaleString()}</span>
          <span className="stat-sub">
            of {manifest?.total_funds?.toLocaleString() || "—"} tracked
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">Watchlist in Top 10</span>
          <span className="stat-value">
            {investedRows.length > 0 ? `${totalInvestedInTop10} / ${investedRows.length}` : "—"}
          </span>
          <span className="stat-sub">
            {investedRows.length > 0 ? "across 8 category boards" : "Add funds to track"}
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">
            Avg Watchlist {metricLabel} ({periodLabel})
          </span>
          <span
            className={`stat-value ${
              avgInvestedReturn === null ? "muted" : avgInvestedReturn >= 0 ? "pos" : "neg"
            }`}
          >
            {investedRows.length > 0 ? formatPct(avgInvestedReturn) : "—"}
          </span>
          <span className="stat-sub">
            {investedRows.length > 0
              ? user
                ? "equal-weighted watchlist"
                : "guest session (unsaved)"
              : "Add funds to track"}
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">Top Watchlist Fund</span>
          <span className={`stat-value ${bestInvested ? "pos" : "muted"}`}>
            {bestInvested ? formatPct(bestInvested.selectedVal) : "—"}
          </span>
          <span className="stat-sub" title={bestInvested?.name}>
            {bestInvested ? bestInvested.name : "No funds added yet"}
          </span>
        </div>
      </section>

      {/* Personal Watchlist Performance (works in guest mode; Sign in & Save to persist) */}
      <section>
        <div className="section-head">
          <div>
            <h2>Watchlist Performance</h2>
            <span className="section-sub">
              {user
                ? `Synced to ${user.email}`
                : investedRows.length > 0
                ? "Temporary guest session — click Sign in & Save to keep these funds on your Google account"
                : "Add funds to track now, or sign in with Google to load a saved list"}
            </span>
          </div>
          <div className="control-right">
            {saveMessage && (
              <span
                className="section-sub pos"
                style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                <Check size={13} /> {saveMessage}
              </span>
            )}
            {hasUnsavedChanges && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={() => saveWatchlist()}
              >
                <Save size={13} />{" "}
                {saving ? "Saving..." : user ? "Save Watchlist" : "Sign in & Save"}
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => setManageOpen(true)}
            >
              <Plus size={13} /> Manage Funds
            </button>
            {investedRows.length > 0 && (
              <button type="button" className="btn" onClick={clearWatchlist}>
                <Trash2 size={13} /> Clear
              </button>
            )}
          </div>
        </div>

        {investedRows.length === 0 ? (
          <div className="surface auth-empty">
            <div className="auth-empty-text">
              <strong>Track your mutual fund watchlist</strong>
              <span>
                {user
                  ? "Add your invested funds and save them to your Google account so they load every time you sign in."
                  : "Browse or paste your funds to explore right away. Sign in with Google loads a saved list. Use Sign in & Save to keep funds selected in this browser."}
              </span>
            </div>
            <div className="control-right">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setManageOpen(true)}
              >
                <Plus size={14} /> Add Mutual Funds
              </button>
              {!user && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    guestSessionUnsaved ? signInAndSaveGuestSession() : signInWithGoogle()
                  }
                >
                  <LogIn size={14} />{" "}
                  {guestSessionUnsaved ? "Sign in & Save" : "Sign in with Google"}
                </button>
              )}
            </div>
          </div>
        ) : (
          <LeaderboardCard
            title={`My Funds (${investedRows.length})`}
            rows={investedRows}
            totalInCategory={investedRows.length}
            metricLabel={metricLabel}
            periodLabel={periodLabel}
            highlightAll
            viewKey="my-funds"
          />
        )}
      </section>

      {/* 8 Category Leaderboards */}
      <section>
        <div className="section-head">
          <div>
            <h2>Category Leaders</h2>
            <span className="section-sub">
              Top 10 per category{user ? " plus your starred funds" : ""}
            </span>
          </div>
        </div>

        <div className="grid-2">
          {categoryBoards.map((board) => (
            <LeaderboardCard
              key={board.id}
              viewKey={board.id}
              title={board.title}
              rows={board.rows}
              totalInCategory={board.totalInCategory}
              metricLabel={metricLabel}
              periodLabel={periodLabel}
            />
          ))}
        </div>
      </section>

      <ManageWatchlistModal open={manageOpen} onClose={() => setManageOpen(false)} />
    </div>
  );
}
