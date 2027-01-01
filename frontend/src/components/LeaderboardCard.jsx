import React from "react";
import { useSessionState } from "../lib/useSessionState";
import { BarChart2, List, Star } from "lucide-react";
import PlotlyChart from "./PlotlyChart";
import { formatPct } from "../lib/fundLogic";
import { fundAlertTone, findNavSeries } from "../lib/fundScore";
import { useFilters } from "../state/FiltersContext";

export default function LeaderboardCard({
  title,
  rows,
  totalInCategory,
  metricLabel,
  periodLabel,
  highlightAll = false,
  viewKey,
}) {
  const [viewMode, setViewMode] = useSessionState(`imf_leader_view_${viewKey || title}`, "table");
  const { setSelectedFund, toggleInvested, theme, rankHistory } = useFilters();

  const invColor = theme === "dark" ? "#c7d2fe" : "#312e81";
  const barPosColor = theme === "dark" ? "#6366f1" : "#6366f1";
  const alertColor = theme === "dark" ? "#f87171" : "#b42318";
  const isAlert = (r) =>
    fundAlertTone({
      fund: r,
      navPoints: findNavSeries(rankHistory?.navSeries, r.name),
      lossValue: r.selectedVal,
    });

  const chartValues = rows
    .map((r) => r.selectedVal)
    .filter((v) => typeof v === "number" && Number.isFinite(v));
  const chartMin = chartValues.length ? Math.min(0, ...chartValues) : 0;
  const chartMax = chartValues.length ? Math.max(0, ...chartValues) : 0;
  const rightPad = Math.max(4, chartMax * 0.2);
  const leftPad = Math.max(1.5, Math.abs(chartMin) * 0.2);
  const hasNegative = chartMin < 0;
  const orderedRows = [...rows].reverse();
  const chartNames = orderedRows.map((r) =>
    r.name.length > 28 ? `${r.name.slice(0, 26)}…` : r.name
  );
  const chartVals = orderedRows.map((r) => r.selectedVal ?? 0);
  const negativeRows = orderedRows
    .map((r, i) => ({ row: r, name: chartNames[i], value: chartVals[i] }))
    .filter((item) => item.value < 0);
  const axisMin = hasNegative ? chartMin - leftPad : 0;
  const axisMax = chartMax + rightPad;
  const axisSpan = Math.max(axisMax - axisMin, 1);
  const tickStep = axisSpan > 50 ? 20 : axisSpan > 24 ? 10 : 5;
  const tickStart = Math.ceil(axisMin / tickStep) * tickStep;
  const tickVals = [];
  for (let tick = tickStart; tick <= axisMax + 0.01; tick += tickStep) {
    tickVals.push(Number(tick.toFixed(2)));
  }
  if (hasNegative && !tickVals.includes(0)) tickVals.push(0);
  tickVals.sort((a, b) => a - b);

  const barData = [
    {
      type: "bar",
      orientation: "h",
      y: chartNames,
      x: chartVals,
      customdata: orderedRows.map((r) => r.name),
      marker: {
        color: orderedRows.map((r) => {
          if (isAlert(r)) return alertColor;
          if (r.isInvested) return invColor;
          return barPosColor;
        }),
      },
      text: chartVals.map((v) => (v < 0 ? "" : formatPct(v))),
      textposition: "outside",
      cliponaxis: false,
      showlegend: false,
      hovertemplate: "<b>%{customdata}</b><br>" + metricLabel + ": %{x:.2f}%<extra></extra>",
    },
    ...(negativeRows.length
      ? [
          {
            type: "scatter",
            mode: "text",
            x: negativeRows.map(() => Math.max(chartMax * 0.03, 0.6)),
            y: negativeRows.map((item) => item.name),
            text: negativeRows.map((item) => formatPct(item.value)),
            textposition: "middle right",
            textfont: { size: 11, color: alertColor },
            hoverinfo: "skip",
            hovertemplate: "",
            showlegend: false,
            cliponaxis: false,
          },
        ]
      : []),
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
        <div className="leaderboard-chart">
          <PlotlyChart
            data={barData}
            layout={{
              dragmode: false,
              hovermode: "closest",
              showlegend: false,
              margin: { t: 8, r: 58, b: 52, l: 132 },
              yaxis: { automargin: true, fixedrange: true, tickfont: { size: 11 } },
              xaxis: {
                ticksuffix: "%",
                title: { text: `${metricLabel} (${periodLabel})`, standoff: 12 },
                tickfont: { size: 10 },
                tickvals: tickVals,
                ticktext: tickVals.map((v) => `${v}%`),
                automargin: true,
                fixedrange: true,
                range: [axisMin, axisMax],
              },
            }}
            config={{ displayModeBar: false, scrollZoom: false, doubleClick: false }}
            style={{ height: `${Math.max(250, rows.length * 27 + 44)}px`, width: "100%" }}
          />
        </div>
      ) : (
        <div className="table-scroll leaderboard-table">
          <table className="fin-table fixed-cols">
            <thead>
              <tr>
                <th style={{ width: 42 }}>#</th>
                <th>Fund</th>
                <th className="age-col">Age</th>
                <th className="num metric-col">{metricLabel}</th>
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
                        <span className={`fund-title ${isAlert(r) ? "neg" : ""}`} title={r.name}>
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
