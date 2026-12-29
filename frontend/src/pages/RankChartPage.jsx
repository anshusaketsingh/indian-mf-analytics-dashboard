import React, { useMemo, useState } from "react";
import PlotlyChart from "../components/PlotlyChart";
import { useFilters } from "../state/FiltersContext";

const PALETTE = [
  "#6366f1", "#10b981", "#f59e0b", "#ef4444", "#06b6d4",
  "#8b5cf6", "#ec4899", "#14b8a6", "#f97316", "#3b82f6",
  "#84cc16", "#a855f7", "#e11d48", "#0ea5e9",
];

export default function RankChartPage() {
  const { rankHistory } = useFilters();
  const [selectedNames, setSelectedNames] = useState(null);

  const fundNames = useMemo(
    () => Object.keys(rankHistory?.rankSeries || {}).sort(),
    [rankHistory]
  );

  const activeSet = useMemo(() => {
    if (!selectedNames) return new Set(fundNames);
    return new Set(selectedNames);
  }, [selectedNames, fundNames]);

  const toggleFund = (name) => {
    setSelectedNames((prev) => {
      const cur = new Set(prev || fundNames);
      if (cur.has(name)) {
        if (cur.size === 1) return Array.from(cur);
        cur.delete(name);
      } else {
        cur.add(name);
      }
      return Array.from(cur);
    });
  };

  // 1. Tableau `Invested Mutual Fund Rank Chart` (12M MoM Growth Dense Rank Bump Chart)
  const rankTraces = useMemo(() => {
    const series = rankHistory?.rankSeries || {};
    return fundNames
      .filter((n) => activeSet.has(n))
      .map((name, idx) => {
        const pts = series[name] || [];
        return {
          type: "scatter",
          mode: "lines+markers",
          name,
          x: pts.map((p) => p.month),
          y: pts.map((p) => p.rank),
          line: { width: 2.5, color: PALETTE[idx % PALETTE.length] },
          marker: { size: 7 },
          customdata: pts.map((p) => p.momPct),
          hovertemplate:
            "<b>" +
            name +
            "</b><br>%{x}<br>Rank: #%{y}<br>MoM Growth: %{customdata:+.2f}%<extra></extra>",
        };
      });
  }, [rankHistory, fundNames, activeSet]);

  // 2. 12M MoM Growth % Line Chart
  const momTraces = useMemo(() => {
    const series = rankHistory?.rankSeries || {};
    return fundNames
      .filter((n) => activeSet.has(n))
      .map((name, idx) => {
        const pts = series[name] || [];
        return {
          type: "scatter",
          mode: "lines+markers",
          name,
          x: pts.map((p) => p.month),
          y: pts.map((p) => p.momPct),
          line: { width: 2, color: PALETTE[idx % PALETTE.length] },
          marker: { size: 5 },
          hovertemplate: "<b>" + name + "</b><br>%{x}<br>MoM: %{y:+.2f}%<extra></extra>",
        };
      });
  }, [rankHistory, fundNames, activeSet]);

  // 3. Rebased-to-100 3-Year Operational NAV Comparison
  const rebasedTraces = useMemo(() => {
    const series = rankHistory?.navSeries || {};
    return fundNames
      .filter((n) => activeSet.has(n))
      .map((name, idx) => {
        const pts = series[name] || [];
        const base = pts[0]?.v;
        if (!base) return null;
        return {
          type: "scatter",
          mode: "lines",
          name,
          x: pts.map((p) => p.d),
          y: pts.map((p) => Number(((p.v / base) * 100).toFixed(2))),
          line: { width: 2, color: PALETTE[idx % PALETTE.length] },
          hovertemplate:
            "<b>" + name + "</b><br>%{x}<br>Indexed Value: %{y:.1f}<extra></extra>",
        };
      })
      .filter(Boolean);
  }, [rankHistory, fundNames, activeSet]);

  if (fundNames.length === 0) {
    return (
      <div className="card empty-state">
        No invested fund rank history available in the current data build.
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Filter Invested Funds</h3>
            <p className="card-subtitle">
              Click funds to focus or compare trajectories ({activeSet.size} of {fundNames.length} shown)
            </p>
          </div>
          <button
            type="button"
            className="reset-btn"
            onClick={() => setSelectedNames(null)}
          >
            Show All
          </button>
        </div>
        <div className="chip-cloud">
          {fundNames.map((name, idx) => (
            <button
              key={name}
              type="button"
              className={`chip ${activeSet.has(name) ? "active" : ""}`}
              style={
                activeSet.has(name)
                  ? { borderColor: PALETTE[idx % PALETTE.length] }
                  : undefined
              }
              onClick={() => toggleFund(name)}
            >
              <span
                className="color-dot"
                style={{ background: PALETTE[idx % PALETTE.length] }}
              />
              {name}
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Invested Mutual Fund Rank Chart (Trailing 12 Months)</h3>
            <p className="card-subtitle">
              Monthly Dense Rank by Month-over-Month (MoM) Operational NAV Growth (#1 at top)
            </p>
          </div>
        </div>
        <PlotlyChart
          data={rankTraces}
          layout={{
            yaxis: {
              autorange: "reversed",
              dtick: 1,
              title: "MoM Growth Rank",
            },
            legend: { orientation: "h", y: -0.22 },
            margin: { t: 16, r: 20, b: 95, l: 55 },
          }}
          style={{ height: "460px" }}
        />
      </div>

      <div className="leaders-grid">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Monthly MoM Growth (%)</h3>
              <p className="card-subtitle">Month-end operational NAV percentage change</p>
            </div>
          </div>
          <PlotlyChart
            data={momTraces}
            layout={{
              yaxis: { ticksuffix: "%", title: "MoM Growth %" },
              legend: { orientation: "h", y: -0.28 },
              margin: { t: 16, r: 16, b: 110, l: 52 },
            }}
            style={{ height: "380px" }}
          />
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">3-Year Normalized Growth (Base = 100)</h3>
              <p className="card-subtitle">Weekly operational NAV indexed to 100 at start</p>
            </div>
          </div>
          <PlotlyChart
            data={rebasedTraces}
            layout={{
              yaxis: { title: "Indexed Value (100 = Start)" },
              legend: { orientation: "h", y: -0.28 },
              margin: { t: 16, r: 16, b: 110, l: 52 },
            }}
            style={{ height: "380px" }}
          />
        </div>
      </div>
    </div>
  );
}
