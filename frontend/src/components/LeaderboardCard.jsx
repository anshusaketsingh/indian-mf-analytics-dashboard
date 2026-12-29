import React, { useState } from "react";
import { BarChart2, Table as TableIcon, Star } from "lucide-react";
import PlotlyChart from "./PlotlyChart";
import { formatPct } from "../lib/fundLogic";
import { useFilters } from "../state/FiltersContext";

/**
 * Reusable Category Leaderboard Card inheriting Tableau's `Rank <= 10 OR Invested` rule,
 * `*` invested indicator, and `▲` / `▼` performance badges.
 */
export default function LeaderboardCard({
  title,
  subtitle,
  rows,
  totalInCategory,
  metricLabel,
  periodLabel,
  highlightAll = false,
}) {
  const [viewMode, setViewMode] = useState("table");
  const { setSelectedFund, toggleInvested } = useFilters();

  const barData = [
    {
      type: "bar",
      orientation: "h",
      y: [...rows].reverse().map((r) => (r.isInvested ? `★ ${r.name}` : r.name)),
      x: [...rows].reverse().map((r) => r.selectedVal ?? 0),
      marker: {
        color: [...rows].reverse().map((r) => {
          if (r.isInvested) return "#6366f1";
          return (r.selectedVal ?? 0) >= 0 ? "#10b981" : "#ef4444";
        }),
        line: { width: 0 },
      },
      text: [...rows].reverse().map((r) => formatPct(r.selectedVal)),
      textposition: "outside",
      hovertemplate: "<b>%{y}</b><br>" + metricLabel + ": %{x:.2f}%<extra></extra>",
    },
  ];

  const barLayout = {
    margin: { t: 10, r: 55, b: 30, l: 190 },
    yaxis: { automargin: true, tickfont: { size: 11 } },
    xaxis: { title: `${metricLabel} (${periodLabel}) %`, ticksuffix: "%" },
  };

  return (
    <div className="card leaderboard-card">
      <div className="card-header">
        <div>
          <h3 className="card-title">{title}</h3>
          <p className="card-subtitle">
            {subtitle ||
              `Top 10 + Invested • ${totalInCategory.toLocaleString()} schemes`}
          </p>
        </div>
        <div className="view-toggle">
          <button
            type="button"
            className={`icon-btn ${viewMode === "table" ? "active" : ""}`}
            onClick={() => setViewMode("table")}
            title="Table view"
          >
            <TableIcon size={14} />
          </button>
          <button
            type="button"
            className={`icon-btn ${viewMode === "chart" ? "active" : ""}`}
            onClick={() => setViewMode("chart")}
            title="Bar chart view"
          >
            <BarChart2 size={14} />
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">No funds match the active filters.</div>
      ) : viewMode === "chart" ? (
        <PlotlyChart
          data={barData}
          layout={barLayout}
          style={{ height: `${Math.max(260, rows.length * 28 + 50)}px` }}
        />
      ) : (
        <div className="table-scroll">
          <table className="data-table compact">
            <thead>
              <tr>
                <th style={{ width: 44 }}>#</th>
                <th>Mutual Fund</th>
                <th style={{ width: 72 }}>Age</th>
                <th className="num" style={{ width: 108 }}>
                  {metricLabel}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isPos = (r.selectedVal ?? 0) >= 0;
                const badge = highlightAll
                  ? isPos
                    ? "▲"
                    : "▼"
                  : r.isInvested
                  ? r.rank <= 10
                    ? "▲"
                    : "▼"
                  : "";
                const badgeClass = highlightAll
                  ? isPos
                    ? "up"
                    : "down"
                  : r.rank <= 10
                  ? "up"
                  : "down";

                return (
                  <tr
                    key={`${r.id}-${r.name}`}
                    className={r.isInvested ? "invested-row" : ""}
                    onClick={() => setSelectedFund(r)}
                  >
                    <td className="rank-cell">
                      <span className={`rank-pill ${r.rank <= 3 ? "top3" : ""}`}>
                        {r.rank}
                      </span>
                    </td>
                    <td className="fund-name-cell">
                      <button
                        type="button"
                        className={`star-btn ${r.isInvested ? "starred" : ""}`}
                        title={r.isInvested ? "Remove from Invested" : "Mark as Invested"}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleInvested(r.name);
                        }}
                      >
                        <Star size={13} fill={r.isInvested ? "currentColor" : "none"} />
                      </button>
                      <span className="fund-name-text" title={r.name}>
                        {r.name}
                      </span>
                      {badge && (
                        <span
                          className={`perf-arrow ${badgeClass}`}
                          title={
                            highlightAll
                              ? isPos
                                ? "Positive return"
                                : "Negative return"
                              : r.rank <= 10
                              ? "Invested fund in Top 10"
                              : "Invested fund outside Top 10"
                          }
                        >
                          {badge}
                        </span>
                      )}
                    </td>
                    <td className="muted-cell">{r.age}</td>
                    <td className={`num val-cell ${r.selectedVal === null ? "muted-cell" : isPos ? "pos" : "neg"}`}>
                      {formatPct(r.selectedVal)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
