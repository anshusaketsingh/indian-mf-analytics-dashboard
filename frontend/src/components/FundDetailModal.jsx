import React from "react";
import { X, Star } from "lucide-react";
import PlotlyChart from "./PlotlyChart";
import { useFilters } from "../state/FiltersContext";
import { METRICS, PERIOD_SHORT, formatNav, formatPct, getMetricValue } from "../lib/fundLogic";
import { findNavSeries, fundAlertTone } from "../lib/fundScore";

/**
 * Right-side slide-over drawer for inspecting any mutual fund in depth.
 */
export default function FundDetailModal() {
  const {
    selectedFund,
    setSelectedFund,
    investedSet,
    toggleInvested,
    rankHistory,
    metricKey,
    periodIndex,
    theme,
  } = useFilters();

  if (!selectedFund) return null;

  const isInvested = investedSet.has(selectedFund.name);
  const navSeries = findNavSeries(rankHistory?.navSeries, selectedFund) || [];
  const activeMetric = METRICS.find((m) => m.key === metricKey) || METRICS[3];
  const activeArr = selectedFund[metricKey] || [];
  const barPos = theme === "dark" ? "#818cf8" : "#4338ca";
  const alertColor = theme === "dark" ? "#f87171" : "#b42318";
  const selectedVal = getMetricValue(selectedFund, metricKey, periodIndex);
  const fundAlert = fundAlertTone({
    fund: selectedFund,
    navPoints: findNavSeries(rankHistory?.navSeries, selectedFund),
    lossValue: selectedVal,
  });

  const horizonBarData = [
    {
      type: "bar",
      x: PERIOD_SHORT,
      y: activeArr.map((v) => v ?? 0),
      marker: {
        color: activeArr.map((v) =>
          v === null ? "rgba(113,113,122,0.2)" : v < 0 || fundAlert ? alertColor : barPos
        ),
      },
      text: activeArr.map((v) => formatPct(v)),
      textposition: "outside",
      cliponaxis: false,
      hovertemplate: "<b>%{x}</b><br>" + activeMetric.label + ": %{y:.2f}%<extra></extra>",
    },
  ];

  const navLineData =
    navSeries.length > 0
      ? [
          {
            type: "scatter",
            mode: "lines+text",
            x: navSeries.map((p) => p.d),
            y: navSeries.map((p) => p.v),
            text: navSeries.map((p, i) =>
              i === 0 || i === navSeries.length - 1 ? `₹${p.v.toFixed(2)}` : ""
            ),
            textposition: "top center",
            textfont: { size: 10 },
            cliponaxis: false,
            line: { color: fundAlert ? alertColor : barPos, width: 2 },
            fill: "tozeroy",
            fillcolor: fundAlert
              ? theme === "dark"
                ? "rgba(248, 113, 113, 0.12)"
                : "rgba(180, 35, 24, 0.08)"
              : theme === "dark"
                ? "rgba(129, 140, 248, 0.10)"
                : "rgba(67, 56, 202, 0.08)",
            hovertemplate: "%{x}<br>NAV: ₹%{y:.2f}<extra></extra>",
          },
        ]
      : null;

  return (
    <div className="drawer-backdrop" onClick={() => setSelectedFund(null)}>
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <h2 className={fundAlert ? "neg" : ""}>{selectedFund.name}</h2>
            <p className="section-sub" style={{ marginTop: 4 }}>
              {selectedFund.fh} · {selectedFund.cat} · {selectedFund.ip} ({selectedFund.pt}) · Age{" "}
              {selectedFund.age}
            </p>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="btn"
              onClick={() => toggleInvested(selectedFund.name)}
            >
              <Star
                size={14}
                fill={isInvested ? "currentColor" : "none"}
                style={{ color: isInvested ? "var(--star)" : undefined }}
              />
              {isInvested ? "Invested" : "Watch"}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSelectedFund(null)}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="drawer-kpis">
          <div className="drawer-kpi">
            <span>Latest NAV ({selectedFund.navDt || "—"})</span>
            <strong>{formatNav(selectedFund.nav)}</strong>
          </div>
          <div className="drawer-kpi">
            <span>1Y SIP XIRR</span>
            <strong className={(selectedFund.xirr?.[3] ?? 0) >= 0 ? "pos" : "neg"}>
              {formatPct(selectedFund.xirr?.[3])}
            </strong>
          </div>
          <div className="drawer-kpi">
            <span>5Y CAGR</span>
            <strong className={(selectedFund.cagr?.[5] ?? 0) >= 0 ? "pos" : "neg"}>
              {formatPct(selectedFund.cagr?.[5])}
            </strong>
          </div>
        </div>

        <div>
          <h4 style={{ fontSize: 12, textTransform: "uppercase", color: "var(--muted)", marginBottom: 8 }}>
            Return Matrix
          </h4>
          <div className="surface table-scroll">
            <table className="fin-table">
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
                  <tr key={m.key} style={{ cursor: "default" }}>
                    <td style={{ fontWeight: 500, whiteSpace: "nowrap" }}>{m.label}</td>
                    {(selectedFund[m.key] || []).map((v, i) => (
                      <td
                        key={i}
                        className={`num ret-val ${v === null ? "muted" : v >= 0 ? "pos" : "neg"}`}
                      >
                        {formatPct(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <h4 style={{ fontSize: 12, textTransform: "uppercase", color: "var(--muted)", marginBottom: 8 }}>
            {activeMetric.label} by Horizon
          </h4>
          <div className="surface" style={{ padding: "8px 10px" }}>
            <PlotlyChart
              data={horizonBarData}
              layout={{
                margin: { t: 22, r: 12, b: 32, l: 44 },
                yaxis: { ticksuffix: "%" },
              }}
              style={{ height: "220px" }}
            />
          </div>
        </div>

        {navLineData && (
          <div>
            <h4 style={{ fontSize: 12, textTransform: "uppercase", color: "var(--muted)", marginBottom: 8 }}>
              3-Year NAV Trend
            </h4>
            <div className="surface" style={{ padding: "8px 10px" }}>
              <PlotlyChart
                data={navLineData}
                layout={{
                  margin: { t: 26, r: 36, b: 32, l: 54 },
                  yaxis: { tickprefix: "₹" },
                }}
                style={{ height: "220px" }}
              />
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
