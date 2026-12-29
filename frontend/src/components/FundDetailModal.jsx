import React from "react";
import { X, Star } from "lucide-react";
import PlotlyChart from "./PlotlyChart";
import { useFilters } from "../state/FiltersContext";
import { METRICS, PERIOD_SHORT, formatNav, formatPct } from "../lib/fundLogic";

export default function FundDetailModal() {
  const { selectedFund, setSelectedFund, investedSet, toggleInvested, rankHistory, metricKey } =
    useFilters();

  if (!selectedFund) return null;

  const isInvested = investedSet.has(selectedFund.name);
  const navSeries = rankHistory?.navSeries?.[selectedFund.name] || [];
  const activeMetric = METRICS.find((m) => m.key === metricKey) || METRICS[3];
  const activeArr = selectedFund[metricKey] || [];

  const horizonBarData = [
    {
      type: "bar",
      x: PERIOD_SHORT,
      y: activeArr.map((v) => v ?? 0),
      marker: {
        color: activeArr.map((v) =>
          v === null ? "rgba(148,163,184,0.3)" : v >= 0 ? "#10b981" : "#ef4444"
        ),
      },
      text: activeArr.map((v) => formatPct(v)),
      textposition: "outside",
      hovertemplate: "<b>%{x}</b><br>" + activeMetric.label + ": %{y:.2f}%<extra></extra>",
    },
  ];

  const navLineData =
    navSeries.length > 0
      ? [
          {
            type: "scatter",
            mode: "lines",
            x: navSeries.map((p) => p.d),
            y: navSeries.map((p) => p.v),
            line: { color: "#6366f1", width: 2.5 },
            fill: "tozeroy",
            fillcolor: "rgba(99, 102, 241, 0.10)",
            hovertemplate: "%{x}<br>NAV: ₹%{y:.2f}<extra></extra>",
          },
        ]
      : null;

  return (
    <div className="modal-backdrop" onClick={() => setSelectedFund(null)}>
      <div className="modal-panel card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <div className="modal-title-row">
              <h2>{selectedFund.name}</h2>
              <button
                type="button"
                className={`pill-star-btn ${isInvested ? "starred" : ""}`}
                onClick={() => toggleInvested(selectedFund.name)}
              >
                <Star size={14} fill={isInvested ? "currentColor" : "none"} />
                {isInvested ? "Invested" : "Add to Invested"}
              </button>
            </div>
            <p className="modal-meta">
              {selectedFund.fh} • {selectedFund.ac} • {selectedFund.cat} •{" "}
              {selectedFund.ip} ({selectedFund.pt}) • Age: {selectedFund.age} • Scheme #
              {selectedFund.id}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSelectedFund(null)}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-kpis">
          <div className="mini-kpi">
            <span>Latest NAV</span>
            <strong>{formatNav(selectedFund.nav)}</strong>
            <small>{selectedFund.navDt || "—"}</small>
          </div>
          <div className="mini-kpi">
            <span>1Y SIP XIRR</span>
            <strong className={(selectedFund.xirr?.[3] ?? 0) >= 0 ? "pos" : "neg"}>
              {formatPct(selectedFund.xirr?.[3])}
            </strong>
          </div>
          <div className="mini-kpi">
            <span>3Y SIP XIRR</span>
            <strong className={(selectedFund.xirr?.[4] ?? 0) >= 0 ? "pos" : "neg"}>
              {formatPct(selectedFund.xirr?.[4])}
            </strong>
          </div>
          <div className="mini-kpi">
            <span>5Y CAGR</span>
            <strong className={(selectedFund.cagr?.[5] ?? 0) >= 0 ? "pos" : "neg"}>
              {formatPct(selectedFund.cagr?.[5])}
            </strong>
          </div>
        </div>

        <h4 className="section-heading">Full Return Matrix (All Metrics × Horizons)</h4>
        <div className="table-scroll">
          <table className="data-table compact">
            <thead>
              <tr>
                <th>Metric</th>
                {PERIOD_SHORT.map((p) => (
                  <th key={p} className="num">
                    {p}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {METRICS.map((m) => (
                <tr key={m.key} className={m.key === metricKey ? "invested-row" : ""}>
                  <td>
                    <strong>{m.label}</strong>
                  </td>
                  {(selectedFund[m.key] || []).map((v, i) => (
                    <td
                      key={i}
                      className={`num ${v === null ? "muted-cell" : v >= 0 ? "pos" : "neg"}`}
                    >
                      {formatPct(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="modal-charts-grid">
          <div>
            <h4 className="section-heading">{activeMetric.label} Across Horizons</h4>
            <PlotlyChart
              data={horizonBarData}
              layout={{
                margin: { t: 24, r: 16, b: 36, l: 48 },
                yaxis: { ticksuffix: "%" },
              }}
              style={{ height: "240px" }}
            />
          </div>

          {navLineData && (
            <div>
              <h4 className="section-heading">3-Year Operational NAV Trend</h4>
              <PlotlyChart
                data={navLineData}
                layout={{
                  margin: { t: 24, r: 16, b: 36, l: 55 },
                  yaxis: { tickprefix: "₹" },
                }}
                style={{ height: "240px" }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
