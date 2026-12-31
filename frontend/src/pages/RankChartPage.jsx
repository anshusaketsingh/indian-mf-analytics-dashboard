import React, { useMemo, useState } from "react";
import { LogIn, Plus } from "lucide-react";
import PlotlyChart from "../components/PlotlyChart";
import ManageWatchlistModal from "../components/ManageWatchlistModal";
import { useAuth } from "../state/AuthContext";
import { useCas } from "../state/CasContext";
import { useFilters } from "../state/FiltersContext";
import { METRICS, formatPct, rankFunds } from "../lib/fundLogic";

// Cohesive monochrome indigo-slate ramp (deepest -> softest)
const MONO_LIGHT = [
  "#1e1b4b", "#312e81", "#3730a3", "#4338ca", "#4f46e5",
  "#5b52e8", "#6366f1", "#7578f4", "#818cf8", "#949ffa",
  "#a5b4fc", "#b6c3fd", "#c7d2fe", "#dbe2fe",
];

const MONO_DARK = [
  "#e0e7ff", "#c7d2fe", "#b4c1fd", "#a5b4fc", "#92a3fa",
  "#818cf8", "#727cf5", "#6366f1", "#5758ea", "#4f46e5",
  "#4338ca", "#3730a3", "#312e81", "#272566",
];

function stdDev(nums) {
  if (!nums || nums.length < 2) return null;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const v = nums.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (nums.length - 1);
  return Math.sqrt(v);
}

function formatINR(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (Math.abs(val) >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
  if (Math.abs(val) >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
  return `₹${Math.round(val).toLocaleString("en-IN")}`;
}

export default function RankChartPage() {
  const { user, signInWithGoogle, signInAndSaveGuestSession, hasUnsavedChanges } = useAuth();
  const { casData, cgsData } = useCas();
  const guestSessionUnsaved =
    !user && (hasUnsavedChanges || Boolean(casData) || Boolean(cgsData));
  const { filteredFunds, rankHistory, investedSet, metricKey, periodIndex, periodLabel, theme } =
    useFilters();

  const palette = theme === "dark" ? MONO_DARK : MONO_LIGHT;
  const accentPrimary = theme === "dark" ? "#a5b4fc" : "#3730a3";

  const [tab, setTab] = useState("rebased");
  const [sipMonthly, setSipMonthly] = useState(10000);
  const [manageOpen, setManageOpen] = useState(false);

  const metricLabel = METRICS.find((m) => m.key === metricKey)?.label || "SIP XIRR";

  const investedMeta = useMemo(() => {
    if (investedSet.size === 0) return [];
    const onlyInv = filteredFunds.filter((f) => investedSet.has(f.name));
    return rankFunds(onlyInv, metricKey, periodIndex, investedSet);
  }, [filteredFunds, investedSet, metricKey, periodIndex]);

  // Only show history series for funds currently in the user's watchlist
  const fundNames = useMemo(() => {
    const available = Object.keys(rankHistory?.rankSeries || {});
    return available.filter((n) => investedSet.has(n)).sort();
  }, [rankHistory, investedSet]);

  const categoryBreakdown = useMemo(() => {
    const counts = new Map();
    for (const f of investedMeta) counts.set(f.cat, (counts.get(f.cat) || 0) + 1);
    const entries = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    return { labels: entries.map(([k]) => k), values: entries.map(([, v]) => v) };
  }, [investedMeta]);

  const sipSim = useMemo(() => {
    const rows = investedMeta
      .filter((f) => typeof f.sip?.[4] === "number")
      .map((f) => {
        const inv = sipMonthly * 36;
        const val = inv * (1 + f.sip[4] / 100);
        return { name: f.name, inv, val, gain: val - inv, xirr: f.xirr?.[4] };
      })
      .sort((a, b) => b.val - a.val);
    const totalInv = rows.reduce((a, r) => a + r.inv, 0);
    const totalVal = rows.reduce((a, r) => a + r.val, 0);
    return { rows, totalInv, totalVal, totalGain: totalVal - totalInv };
  }, [investedMeta, sipMonthly]);

  const riskPoints = useMemo(() => {
    const series = rankHistory?.rankSeries || {};
    const byName = new Map(investedMeta.map((f) => [f.name, f]));
    return fundNames
      .map((name) => {
        const mom = (series[name] || []).map((p) => p.momPct).filter((v) => typeof v === "number");
        const vol = stdDev(mom);
        const m = byName.get(name);
        if (vol === null || m?.selectedVal === null || m?.selectedVal === undefined) return null;
        return { name, vol: Number(vol.toFixed(2)), ret: Number(m.selectedVal.toFixed(2)), cat: m.cat };
      })
      .filter(Boolean);
  }, [rankHistory, investedMeta, fundNames]);

  const rebasedTraces = useMemo(() => {
    const series = rankHistory?.navSeries || {};
    return fundNames
      .map((name, idx) => {
        const pts = series[name] || [];
        const base = pts[0]?.v;
        if (!base) return null;
        const indexed = pts.map((p) => Number(((p.v / base) * 100).toFixed(2)));
        return {
          type: "scatter",
          mode: "lines+text",
          name,
          x: pts.map((p) => p.d),
          y: indexed,
          text: indexed.map((v, i) => (i === indexed.length - 1 ? `${v.toFixed(0)}` : "")),
          textposition: "middle right",
          textfont: { size: 9.5, color: palette[idx % palette.length] },
          cliponaxis: false,
          line: { width: idx < 3 ? 2.2 : 1.5, color: palette[idx % palette.length] },
          opacity: idx < 5 ? 0.95 : 0.72,
          hovertemplate: "<b>" + name + "</b><br>%{x}: %{y:.1f}<extra></extra>",
        };
      })
      .filter(Boolean);
  }, [rankHistory, fundNames, palette]);

  const rankTraces = useMemo(() => {
    const series = rankHistory?.rankSeries || {};
    return fundNames.map((name, idx) => {
      const pts = series[name] || [];
      return {
        type: "scatter",
        mode: "lines+markers+text",
        name,
        x: pts.map((p) => p.month),
        y: pts.map((p) => p.rank),
        text: pts.map((p) => `${p.rank}`),
        textposition: "top center",
        textfont: { size: 9, color: palette[idx % palette.length] },
        cliponaxis: false,
        line: { width: 1.8, color: palette[idx % palette.length] },
        marker: { size: 5, color: palette[idx % palette.length] },
        opacity: 0.85,
        customdata: pts.map((p) => p.momPct),
        hovertemplate: "<b>" + name + "</b><br>%{x} · Rank #%{y} (%{customdata:+.2f}%)<extra></extra>",
      };
    });
  }, [rankHistory, fundNames, palette]);

  const heatmap = useMemo(() => {
    const months = rankHistory?.months || [];
    const series = rankHistory?.rankSeries || {};
    const rows = fundNames.map((name) => {
      const byMonth = new Map((series[name] || []).map((p) => [p.month, p.momPct]));
      return { name, cells: months.map((m) => (byMonth.has(m) ? byMonth.get(m) : null)) };
    });
    return { months, rows };
  }, [rankHistory, fundNames]);

  const avgReturn = useMemo(() => {
    const vals = investedMeta.map((f) => f.selectedVal).filter((v) => v !== null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }, [investedMeta]);

  if (investedMeta.length === 0) {
    return (
      <>
        <div className="surface auth-empty">
          <div className="auth-empty-text">
            <strong>No funds in your portfolio yet</strong>
            <span>
              {user
                ? "Add and save your mutual funds to unlock Category Allocation, 3-Year SIP breakdown, and historical analytics."
                : "Add or paste your mutual funds to preview Portfolio analytics now. Use Sign in & Save to keep that list on your Google account."}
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
        <ManageWatchlistModal open={manageOpen} onClose={() => setManageOpen(false)} />
      </>
    );
  }

  return (
    <div className="page-stack">
      {/* Clean 4-stat Portfolio Strip */}
      <section className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Registered Funds</span>
          <span className="stat-value">{investedMeta.length}</span>
          <span className="stat-sub">{categoryBreakdown.labels.length} SEBI categories</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Avg {metricLabel} ({periodLabel})</span>
          <span className={`stat-value ${(avgReturn ?? 0) >= 0 ? "pos" : "neg"}`}>
            {formatPct(avgReturn)}
          </span>
          <span className="stat-sub">equal-weighted</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">3Y SIP Value ({formatINR(sipMonthly)}/mo each)</span>
          <span className="stat-value">{formatINR(sipSim.totalVal)}</span>
          <span className="stat-sub">
            Invested {formatINR(sipSim.totalInv)} ({sipSim.rows.length} funds)
          </span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">3Y Net SIP Gain</span>
          <span className={`stat-value ${sipSim.totalGain >= 0 ? "pos" : "neg"}`}>
            {sipSim.totalGain >= 0 ? "+" : ""}
            {formatINR(sipSim.totalGain)}
          </span>
          <span className="stat-sub">
            {sipSim.totalInv > 0 ? formatPct((sipSim.totalGain / sipSim.totalInv) * 100) : "—"}
          </span>
        </div>
      </section>

      {/* Clean 2-Column Allocation & 3Y SIP Simulator */}
      <section className="grid-2">
        <div className="surface">
          <div className="card-head">
            <h3>Category Allocation</h3>
            <span className="card-head-meta">{investedMeta.length} funds</span>
          </div>
          <div className="surface-padded">
            <PlotlyChart
              data={[
                {
                  type: "pie",
                  hole: 0.68,
                  sort: true,
                  direction: "clockwise",
                  rotation: 0,
                  labels: categoryBreakdown.labels,
                  values: categoryBreakdown.values,
                  marker: {
                    colors: categoryBreakdown.labels.map(
                      (_, i) => palette[Math.min(palette.length - 1, i * 2)]
                    ),
                    line: { color: theme === "dark" ? "#111113" : "#ffffff", width: 2 },
                  },
                  textinfo: "value+percent",
                  textposition: "auto",
                  textfont: { size: 10.5 },
                  hovertemplate: "<b>%{label}</b><br>%{value} funds (%{percent})<extra></extra>",
                },
              ]}
              layout={{
                showlegend: true,
                legend: { orientation: "v", x: 1.02, y: 0.5, font: { size: 11.5 } },
                margin: { t: 14, r: 140, b: 14, l: 14 },
                annotations: [
                  {
                    text: `<b>${investedMeta.length}</b><br>funds`,
                    showarrow: false,
                    font: { size: 14, color: accentPrimary },
                  },
                ],
              }}
              style={{ height: "290px" }}
            />
          </div>
        </div>

        <div className="surface">
          <div className="card-head">
            <div>
              <h3>3-Year SIP Breakdown</h3>
              <span className="card-head-meta">Actual historical AMFI SIP returns</span>
            </div>
            <select
              className="select-clean"
              value={sipMonthly}
              onChange={(e) => setSipMonthly(Number(e.target.value))}
            >
              <option value={5000}>₹5,000 / mo</option>
              <option value={10000}>₹10,000 / mo</option>
              <option value={25000}>₹25,000 / mo</option>
              <option value={50000}>₹50,000 / mo</option>
            </select>
          </div>
          <div className="table-scroll">
            <table className="fin-table">
              <thead>
                <tr>
                  <th>Fund</th>
                  <th className="num">Corpus</th>
                  <th className="num">Gain</th>
                </tr>
              </thead>
              <tbody>
                {sipSim.rows.slice(0, 10).map((r) => (
                  <tr key={r.name} style={{ cursor: "default" }}>
                    <td className="fund-title">{r.name}</td>
                    <td className="num ret-val">{formatINR(r.val)}</td>
                    <td className={`num ret-val ${r.gain >= 0 ? "pos" : "neg"}`}>
                      {r.gain >= 0 ? "+" : ""}
                      {formatINR(r.gain)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Historical Trajectory Analytics (when NAV series is available for watched funds) */}
      {fundNames.length > 0 && (
        <section className="surface">
          <div className="card-head">
            <div>
              <h3>Historical Trajectory</h3>
              <span className="card-head-meta">
                {tab === "rebased" && "3-Year operational NAV indexed to 100"}
                {tab === "heatmap" && "Trailing 12-month Month-over-Month NAV returns"}
                {tab === "risk" && `12M monthly volatility vs. ${metricLabel} (${periodLabel})`}
                {tab === "rank" && "Trailing 12-month MoM growth dense rank (#1 at top)"}
              </span>
            </div>

            <div className="segmented">
              <button
                type="button"
                className={`seg-btn ${tab === "rebased" ? "active" : ""}`}
                onClick={() => setTab("rebased")}
              >
                3Y Growth
              </button>
              <button
                type="button"
                className={`seg-btn ${tab === "heatmap" ? "active" : ""}`}
                onClick={() => setTab("heatmap")}
              >
                Monthly Heatmap
              </button>
              <button
                type="button"
                className={`seg-btn ${tab === "risk" ? "active" : ""}`}
                onClick={() => setTab("risk")}
              >
                Risk vs Return
              </button>
              <button
                type="button"
                className={`seg-btn ${tab === "rank" ? "active" : ""}`}
                onClick={() => setTab("rank")}
              >
                Rank Trend
              </button>
            </div>
          </div>

          <div className="surface-padded">
            {tab === "rebased" && (
              <PlotlyChart
                data={rebasedTraces}
                layout={{
                  yaxis: { title: "Indexed (100 = Start)" },
                  legend: { orientation: "h", y: -0.22 },
                  margin: { t: 14, r: 44, b: 96, l: 54 },
                }}
                style={{ height: "400px" }}
              />
            )}

            {tab === "heatmap" && (
              <div className="table-scroll">
                <table className="fin-table">
                  <thead>
                    <tr>
                      <th style={{ minWidth: 210 }}>Fund</th>
                      {heatmap.months.map((m) => (
                        <th key={m} className="num" style={{ minWidth: 66 }}>
                          {m}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {heatmap.rows.map((row) => (
                      <tr key={row.name} style={{ cursor: "default" }}>
                        <td className="fund-title">{row.name}</td>
                        {row.cells.map((v, i) => {
                          if (v === null || v === undefined) {
                            return (
                              <td key={i} className="num muted">
                                —
                              </td>
                            );
                          }
                          const alpha = Math.min(0.24, Math.max(0.05, Math.abs(v) / 18));
                          const bg =
                            theme === "dark"
                              ? `rgba(129, 140, 248, ${alpha})`
                              : `rgba(67, 56, 202, ${alpha})`;
                          return (
                            <td
                              key={i}
                              className={`num ret-val ${v >= 0 ? "pos" : "neg"}`}
                              style={{ background: bg, fontSize: 12 }}
                            >
                              {v > 0 ? "+" : ""}
                              {v.toFixed(1)}%
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === "risk" && (
              <PlotlyChart
                data={[
                  {
                    type: "scatter",
                    mode: "markers+text",
                    x: riskPoints.map((p) => p.vol),
                    y: riskPoints.map((p) => p.ret),
                    text: riskPoints.map(
                      (p) =>
                        `${p.name.split(" ").slice(0, 2).join(" ")} (${
                          p.ret >= 0 ? "+" : ""
                        }${p.ret.toFixed(1)}%)`
                    ),
                    textposition: "top center",
                    textfont: { size: 9.5 },
                    cliponaxis: false,
                    marker: {
                      size: 12,
                      color: riskPoints.map((_, i) => palette[i % palette.length]),
                      line: { width: 1.5, color: theme === "dark" ? "#09090b" : "#ffffff" },
                    },
                    customdata: riskPoints.map((p) => [p.name, p.cat]),
                    hovertemplate:
                      "<b>%{customdata[0]}</b><br>%{customdata[1]}<br>Volatility: %{x:.2f}%<br>Return: %{y:+.2f}%<extra></extra>",
                  },
                ]}
                layout={{
                  xaxis: { title: "12M Monthly Volatility (%)", ticksuffix: "%" },
                  yaxis: { title: `${metricLabel} (${periodLabel}) %`, ticksuffix: "%" },
                  margin: { t: 24, r: 32, b: 48, l: 56 },
                }}
                style={{ height: "400px" }}
              />
            )}

            {tab === "rank" && (
              <PlotlyChart
                data={rankTraces}
                layout={{
                  xaxis: {
                    type: "category",
                    categoryorder: "array",
                    categoryarray: rankHistory?.months || [],
                  },
                  yaxis: { autorange: "reversed", dtick: 1, title: "Rank (#1 Top)" },
                  legend: { orientation: "h", y: -0.22 },
                  margin: { t: 10, r: 16, b: 96, l: 52 },
                }}
                style={{ height: "400px" }}
              />
            )}
          </div>
        </section>
      )}
    </div>
  );
}
