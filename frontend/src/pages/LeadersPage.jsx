import React, { useMemo } from "react";
import { RotateCcw, Trophy, Layers, Star, TrendingUp } from "lucide-react";
import { useFilters } from "../state/FiltersContext";
import LeaderboardCard from "../components/LeaderboardCard";
import {
  LEADER_CATEGORIES,
  METRICS,
  formatPct,
  rankFunds,
} from "../lib/fundLogic";

export default function LeadersPage() {
  const {
    manifest,
    filteredFunds,
    periodIndex,
    periodLabel,
    metricKey,
    investedSet,
    resetInvestedToDefault,
  } = useFilters();

  const metricLabel = METRICS.find((m) => m.key === metricKey)?.label || "SIP XIRR";

  // 1. Invested Mutual Fund Status card (ranked among invested funds)
  const investedRows = useMemo(() => {
    const onlyInvested = filteredFunds.filter((f) => investedSet.has(f.name));
    return rankFunds(onlyInvested, metricKey, periodIndex, investedSet);
  }, [filteredFunds, investedSet, metricKey, periodIndex]);

  // 2. All 8 category leaderboards (Top 10 + any Invested funds outside Top 10)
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
      {/* Executive KPI Strip */}
      <section className="kpi-grid">
        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Active Filtered Schemes</span>
            <Layers size={16} className="kpi-icon" />
          </div>
          <div className="kpi-value">{filteredFunds.length.toLocaleString()}</div>
          <div className="kpi-sub">
            of {manifest?.total_funds?.toLocaleString() || "—"} total •{" "}
            {manifest?.total_nav_rows
              ? `${(manifest.total_nav_rows / 1e6).toFixed(1)}M NAV rows`
              : ""}
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Invested Watchlist</span>
            <Star size={16} className="kpi-icon star-color" />
          </div>
          <div className="kpi-value">
            {investedRows.length}{" "}
            <span className="kpi-unit">({totalInvestedInTop10} in Top 10)</span>
          </div>
          <div className="kpi-sub">
            Avg {metricLabel} ({periodLabel}):{" "}
            <strong className={(avgInvestedReturn ?? 0) >= 0 ? "pos" : "neg"}>
              {formatPct(avgInvestedReturn)}
            </strong>
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Top Invested Performer</span>
            <Trophy size={16} className="kpi-icon pos" />
          </div>
          <div className="kpi-value pos">
            {bestInvested ? formatPct(bestInvested.selectedVal) : "—"}
          </div>
          <div className="kpi-sub truncate" title={bestInvested?.name}>
            {bestInvested ? bestInvested.name : "No invested funds match filters"}
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Active Ranking Metric</span>
            <TrendingUp size={16} className="kpi-icon" />
          </div>
          <div className="kpi-value kpi-value-sm">{metricLabel}</div>
          <div className="kpi-sub">
            Horizon: <strong>{periodLabel}</strong> • Click any fund for drill-down
          </div>
        </div>
      </section>

      {/* Invested Mutual Fund Status (Full-Width Hero Card) */}
      <section className="invested-section">
        <div className="section-toolbar">
          <div>
            <h2>Invested Mutual Fund Status</h2>
            <p className="muted-text">
              Click the star on any fund across the dashboard to customize your watchlist.
            </p>
          </div>
          <button
            type="button"
            className="reset-btn"
            onClick={resetInvestedToDefault}
            title="Restore the default 14 invested funds from Tableau"
          >
            <RotateCcw size={13} /> Reset to 14 Default Funds
          </button>
        </div>

        <LeaderboardCard
          title={`Invested Mutual Funds (${investedRows.length})`}
          subtitle={`Ranked by ${metricLabel} (${periodLabel}) • ▲ positive / ▼ negative`}
          rows={investedRows}
          totalInCategory={investedRows.length}
          metricLabel={metricLabel}
          periodLabel={periodLabel}
          highlightAll
        />
      </section>

      {/* 8 Category Leaderboards Grid */}
      <section>
        <div className="section-toolbar">
          <div>
            <h2>Category Leaderboards</h2>
            <p className="muted-text">
              Top 10 performers per category plus any invested funds outside Top 10 (▲ Top 10, ▼ Outside Top 10).
            </p>
          </div>
        </div>

        <div className="leaders-grid">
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
    </div>
  );
}
