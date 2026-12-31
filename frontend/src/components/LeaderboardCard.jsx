import React, { useState } from "react";
import { BarChart2, List, Star } from "lucide-react";
import PlotlyChart from "./PlotlyChart";
import { formatPct } from "../lib/fundLogic";
import { useFilters } from "../state/FiltersContext";

export default function LeaderboardCard({
  title,
  rows,
  totalInCategory,
  metricLabel,
  periodLabel,
  highlightAll = false,
}) {
  const [viewMode, setViewMode] = useState("table");
  const { setSelectedFund, toggleInvested, theme } = useFilters();

  const invColor = theme === "dark" ? "#c7d2fe" : "#312e81";
  const barPosColor = theme === "dark" ? "#6366f1" : "#6366f1";
  const barNegColor = theme === "dark" ? "#475569" : "#94a3b8";

  const barData = [
    {
      type: "bar",
      orientation: "h",
      y: [...rows]
        .reverse()
        .map((r) => (r.name.length > 32 ? `${r.name.slice(0, 30)}…` : r.name)),
      x: [...rows].reverse().map((r) => r.selectedVal ?? 0),
      customdata: [...rows].reverse().map((r) => r.name),
      marker: {
        color: [...rows].reverse().map((r) => {
          if (r.isInvested) return invColor;
          return (r.selectedVal ?? 0) >= 0 ? barPosColor : barNegColor;
        }),
      },
      text: [...rows].reverse().map((r) => formatPct(r.selectedVal)),
      textposition: "outside",
      cliponaxis: false,
      hovertemplate: "<b>%{customdata}</b><br>" + metricLabel + ": %{x:.2f}%<extra></extra>",
    },
  ];

  return (
    <div className="surface">
      <div className="card-head">
        <div>
          <h3>{title}</h3>
          <span className="card-head-meta">
            {totalInCategory.toLocaleString()} schemes
          </span>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setViewMode((v) => (v === "table" ? "chart" : "table"))}
          title={viewMode === "table" ? "View as bar chart" : "View as table"}
        >
          {viewMode === "table" ? <BarChart2 size={14} /> : <List size={14} />}
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="center-state">No funds match current filters.</div>
      ) : viewMode === "chart" ? (
        <div style={{ padding: "8px 14px" }}>
          <PlotlyChart
            data={barData}
            layout={{
              margin: { t: 8, r: 54, b: 28, l: 190 },
              yaxis: { automargin: true, tickfont: { size: 11 } },
              xaxis: { ticksuffix: "%", title: `${metricLabel} (${periodLabel})` },
            }}
            style={{ height: `${Math.max(250, rows.length * 27 + 44)}px` }}
          />
        </div>
      ) : (
        <div className="table-scroll">
          <table className="fin-table fixed-cols">
            <thead>
              <tr>
                <th style={{ width: 42 }}>#</th>
                <th>Fund</th>
                <th className="age-col">Age</th>
                <th className="num" style={{ width: 96 }}>
                  {metricLabel}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isPos = (r.selectedVal ?? 0) >= 0;
                const showDot = highlightAll || r.isInvested;
                const dotClass = highlightAll
                  ? isPos
                    ? "up"
                    : "down"
                  : r.rank <= 10
                  ? "up"
                  : "down";

                return (
                  <tr
                    key={`${r.id}-${r.name}`}
                    className={r.isInvested ? "is-invested" : ""}
                    onClick={() => setSelectedFund(r)}
                  >
                    <td>
                      <span className={`rank-num ${r.rank <= 3 ? "top" : ""}`}>
                        {r.rank}
                      </span>
                    </td>
                    <td>
                      <div className="fund-cell">
                        <button
                          type="button"
                          className={`star-btn ${r.isInvested ? "starred" : ""}`}
                          title={r.isInvested ? "Remove from Invested" : "Star as Invested"}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleInvested(r.name);
                          }}
                        >
                          <Star size={13} fill={r.isInvested ? "currentColor" : "none"} />
                        </button>
                        <span className="fund-title" title={r.name}>
                          {r.name}
                        </span>
                        {showDot && (
                          <span
                            className={`dot-badge ${dotClass}`}
                            title={
                              highlightAll
                                ? isPos
                                  ? "Positive return"
                                  : "Negative return"
                                : r.rank <= 10
                                ? "Invested — in Top 10"
                                : `Invested — Rank #${r.rank}`
                            }
                          />
                        )}
                      </div>
                    </td>
                    <td className="muted age-col">{r.age}</td>
                    <td
                      className={`num ret-val ${
                        r.selectedVal === null ? "muted" : isPos ? "pos" : "neg"
                      }`}
                    >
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
