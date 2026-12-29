import React, { useMemo, useState } from "react";
import { LogIn, Plus, Save, Check, Trash2 } from "lucide-react";
import { useAuth } from "../state/AuthContext";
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
    hasUnsavedChanges,
    saving,
    saveMessage,
    saveWatchlist,
  } = useAuth();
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
    if (!user || investedSet.size === 0) return [];
    const onlyInvested = filteredFunds.filter((f) => investedSet.has(f.name));
    return rankFunds(onlyInvested, metricKey, periodIndex, investedSet);
  }, [user, filteredFunds, investedSet, metricKey, periodIndex]);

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
            {user ? `${totalInvestedInTop10} / ${investedRows.length}` : "—"}
          </span>
          <span className="stat-sub">
            {user ? "across 8 category boards" : "Sign in to track"}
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
            {user ? formatPct(avgInvestedReturn) : "—"}
          </span>
          <span className="stat-sub">
            {user ? "equal-weighted watchlist" : "Personal to your account"}
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">Top Watchlist Fund</span>
          <span className={`stat-value ${bestInvested ? "pos" : "muted"}`}>
            {bestInvested ? formatPct(bestInvested.selectedVal) : "—"}
          </span>
          <span className="stat-sub" title={bestInvested?.name}>
            {bestInvested ? bestInvested.name : user ? "No funds registered yet" : "Sign in to track"}
          </span>
        </div>
      </section>

      {/* Personal Watchlist Performance (blank until signed in & funds registered) */}
      <section>
        <div className="section-head">
          <div>
            <h2>Watchlist Performance</h2>
            <span className="section-sub">
              {user
                ? `Synced to ${user.email}`
                : "Sign in with Gmail to register and track your funds"}
            </span>
          </div>
          {user && (
            <div className="control-right">
              {saveMessage && (
                <span className="section-sub pos" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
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
                  <Save size={13} /> {saving ? "Saving..." : "Save Watchlist"}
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
          )}
        </div>

        {!user ? (
          <div className="surface auth-empty">
            <div className="auth-empty-text">
              <strong>Track your personal mutual funds</strong>
              <span>
                Sign in with your Google account to register your funds and sync your watchlist across devices.
              </span>
            </div>
            <button type="button" className="btn btn-primary" onClick={signInWithGoogle}>
              <LogIn size={14} /> Sign in with Google
            </button>
          </div>
        ) : investedRows.length === 0 ? (
          <div className="surface auth-empty">
            <div className="auth-empty-text">
              <strong>No funds in your watchlist yet</strong>
              <span>
                Add your invested funds and save them to your Google account so they load every time you sign in.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setManageOpen(true)}
            >
              <Plus size={14} /> Add &amp; Save Mutual Funds
            </button>
          </div>
        ) : (
          <LeaderboardCard
            title={`My Funds (${investedRows.length})`}
            rows={investedRows}
            totalInCategory={investedRows.length}
            metricLabel={metricLabel}
            periodLabel={periodLabel}
            highlightAll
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
