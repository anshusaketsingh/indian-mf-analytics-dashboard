import React, { useEffect, useMemo, useState } from "react";
import { useSessionState } from "../lib/useSessionState";
import { ChevronLeft, LogIn, Plus } from "lucide-react";
import PlotlyChart from "../components/PlotlyChart";
import ManageWatchlistModal from "../components/ManageWatchlistModal";
import { useAuth } from "../state/AuthContext";
import { useCas } from "../state/CasContext";
import { useFilters } from "../state/FiltersContext";
import { METRICS, PERIOD_SHORT, formatPct, rankFunds } from "../lib/fundLogic";
import { findNavSeries, fundAlertDetail, fundAlertTone, WEAK_RISK_REWARD } from "../lib/fundScore";

// Cohesive monochrome indigo-slate ramp (deepest -> softest)
const MONO_LIGHT = [
  "#1e1b4b", "#312e81", "#3730a3", "#4338ca", "#4f46e5",
  "#5b52e8", "#6366f1", "#7578f4", "#818cf8", "#949ffa",
  "#a5b4fc", "#b6c3fd", "#c7d2fe", "#dbe2fe",
];

const SIP_PERIODS = [
  { idx: 3, months: 12 },
  { idx: 4, months: 36 },
  { idx: 5, months: 60 },
  { idx: 6, months: 120 },
  { idx: 7, months: 240 },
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

function parseDay(value) {
  return new Date(`${value}T00:00:00`);
}

/** 1-year rolling lumpsum return from a weekly NAV series. Needs ~1 year of history. */
function rollingOneYear(points) {
  if (!Array.isArray(points) || points.length < 20) return [];
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const end = parseDay(points[i]?.d);
    const endNav = Number(points[i]?.v);
    if (!Number.isFinite(end.getTime()) || !(endNav > 0)) continue;
    const target = new Date(end);
    target.setDate(target.getDate() - 365);
    let j = i;
    while (j >= 0 && parseDay(points[j]?.d) > target) j -= 1;
    if (j < 0) continue;
    const start = points[j];
    const startNav = Number(start?.v);
    const gapDays = (target - parseDay(start.d)) / 86400000;
    if (!(startNav > 0) || gapDays > 14) continue;
    out.push({ d: points[i].d, v: Number((((endNav / startNav) - 1) * 100).toFixed(2)) });
  }
  return out;
}

function formatINR(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (Math.abs(val) >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
  if (Math.abs(val) >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
  return `₹${Math.round(val).toLocaleString("en-IN")}`;
}

function shortAmcName(fh) {
  return String(fh || "Other")
    .replace(/\s*Mutual\s*Fund$/i, "")
    .replace(/\s*Asset\s*Management.*$/i, "")
    .replace(/\s*Capital.*$/i, "")
    .trim() || "Other";
}

export default function RankChartPage() {
  const { user, signInWithGoogle, signInAndSaveGuestSession, hasUnsavedChanges } = useAuth();
  const { casData, cgsData } = useCas();
  const guestSessionUnsaved =
    !user && (hasUnsavedChanges || Boolean(casData) || Boolean(cgsData));
  const {
    filteredFunds,
    rankHistory,
    investedSet,
    metricKey,
    periodIndex,
    periodLabel,
    theme,
    setSelectedFund,
  } = useFilters();

  const palette = theme === "dark" ? MONO_DARK : MONO_LIGHT;
  const accentPrimary = theme === "dark" ? "#a5b4fc" : "#3730a3";
  const alertColor = theme === "dark" ? "#f87171" : "#b42318";

  const [tab, setTab] = useSessionState("imf_portfolio_chart_tab", "rolling");
  const [sipMonthly, setSipMonthly] = useSessionState("imf_portfolio_sip_monthly", 10000);
  const [sipPeriodIndex, setSipPeriodIndex] = useSessionState("imf_portfolio_sip_period", 4);
  const [manageOpen, setManageOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useSessionState("imf_portfolio_alloc_selection", null);
  const [allocBy, setAllocBy] = useSessionState("imf_portfolio_alloc_by", "category");
  const [allocCompact, setAllocCompact] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 720px)");
    const onChange = () => setAllocCompact(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    window.addEventListener("resize", onChange);
    return () => {
      mq.removeEventListener("change", onChange);
      window.removeEventListener("resize", onChange);
    };
  }, []);

  const metricLabel = METRICS.find((m) => m.key === metricKey)?.label || "SIP XIRR";

  const investedMeta = useMemo(() => {
    if (investedSet.size === 0) return [];
    const onlyInv = filteredFunds.filter((f) => investedSet.has(f.name));
    return rankFunds(onlyInv, metricKey, periodIndex, investedSet);
  }, [filteredFunds, investedSet, metricKey, periodIndex]);

  // Show history for every watchlist fund that has NAV or monthly history.
  const fundNames = useMemo(() => {
    return investedMeta
      .filter((fund) => {
        const nav = findNavSeries(rankHistory?.navSeries, fund);
        const mom = rankHistory?.rankSeries?.[fund.id] || rankHistory?.rankSeries?.[fund.name];
        return (Array.isArray(nav) && nav.length > 0) || (Array.isArray(mom) && mom.length > 0);
      })
      .map((fund) => fund.name)
      .sort();
  }, [rankHistory, investedMeta]);

  const alertDetails = useMemo(() => {
    const byName = new Map(investedMeta.map((f) => [f.name, f]));
    const details = new Map();
    for (const name of fundNames) {
      const fund = byName.get(name);
      const detail = fundAlertDetail({
        fund,
        navPoints: findNavSeries(rankHistory?.navSeries, name),
        lossValue: fund?.selectedVal,
        metricLabel,
        periodLabel,
      });
      if (detail.alert) details.set(name, detail);
    }
    return details;
  }, [fundNames, investedMeta, rankHistory, metricLabel, periodLabel]);

  const alertNames = useMemo(() => new Set(alertDetails.keys()), [alertDetails]);

  const alertHover = (name) => {
    const reason = alertDetails.get(name)?.reason;
    return reason ? `<br>Red: ${reason}` : "";
  };

  const seriesColor = (name, idx) =>
    alertNames.has(name) ? alertColor : palette[idx % palette.length];

  const categoryBreakdown = useMemo(() => {
    const groups = new Map();
    for (const f of investedMeta) {
      const cat = f.cat || "Other";
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(f);
    }
    return { labels: Array.from(groups.keys()) };
  }, [investedMeta]);

  const allocationBreakdown = useMemo(() => {
    const groups = new Map();
    for (const f of investedMeta) {
      const key = allocBy === "amc" ? shortAmcName(f.fh) : f.cat || "Other";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }
    const entries = Array.from(groups.entries()).sort((a, b) => b[1].length - a[1].length);
    return {
      labels: entries.map(([k]) => k),
      values: entries.map(([, funds]) => funds.length),
      groups: entries.map(([label, funds]) => ({
        label,
        count: funds.length,
        share: investedMeta.length ? (funds.length / investedMeta.length) * 100 : 0,
        funds: [...funds].sort(
          (a, b) => (b.selectedVal ?? Number.NEGATIVE_INFINITY) - (a.selectedVal ?? Number.NEGATIVE_INFINITY)
        ),
      })),
    };
  }, [investedMeta, allocBy]);

  const selectedCategoryGroup = allocationBreakdown.groups.find((g) => g.label === selectedCategory) || null;
  const allocUnit = allocBy === "amc" ? "AMC" : "category";

  useEffect(() => {
    if (selectedCategory && !allocationBreakdown.labels.includes(selectedCategory)) {
      setSelectedCategory(null);
    }
  }, [selectedCategory, allocationBreakdown.labels]);

  const sipPeriod = SIP_PERIODS.find((period) => period.idx === sipPeriodIndex) || SIP_PERIODS[1];
  const sipPeriodLabel = PERIOD_SHORT[sipPeriod.idx] || "3Y";

  const sipSim = useMemo(() => {
    const rows = investedMeta
      .filter((f) => typeof f.sip?.[sipPeriod.idx] === "number")
      .map((f) => {
        const inv = sipMonthly * sipPeriod.months;
        const val = inv * (1 + f.sip[sipPeriod.idx] / 100);
        return { name: f.name, inv, val, gain: val - inv, xirr: f.xirr?.[sipPeriod.idx] };
      })
      .sort((a, b) => b.val - a.val);
    const totalInv = rows.reduce((a, r) => a + r.inv, 0);
    const totalVal = rows.reduce((a, r) => a + r.val, 0);
    return { rows, totalInv, totalVal, totalGain: totalVal - totalInv };
  }, [investedMeta, sipMonthly, sipPeriod]);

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

  const rollingTraces = useMemo(() => {
    const series = rankHistory?.navSeries || {};
    return fundNames
      .map((name, idx) => {
        const pts = rollingOneYear(series[name] || []);
        if (!pts.length) return null;
        return {
          type: "scatter",
          mode: "lines",
          name,
          x: pts.map((p) => p.d),
          y: pts.map((p) => p.v),
          line: { width: idx < 3 ? 2.2 : 1.5, color: seriesColor(name, idx) },
          opacity: idx < 5 ? 0.95 : 0.72,
          hovertemplate: "<b>" + name + "</b><br>%{x}: %{y:+.1f}%" + alertHover(name) + "<extra></extra>",
        };
      })
      .filter(Boolean);
  }, [rankHistory, fundNames, palette, alertNames, alertColor, alertDetails]);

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
          textfont: { size: 9.5, color: seriesColor(name, idx) },
          cliponaxis: false,
          line: { width: idx < 3 ? 2.2 : 1.5, color: seriesColor(name, idx) },
          opacity: idx < 5 ? 0.95 : 0.72,
          hovertemplate: "<b>" + name + "</b><br>%{x}: %{y:.1f}" + alertHover(name) + "<extra></extra>",
        };
      })
      .filter(Boolean);
  }, [rankHistory, fundNames, palette, alertNames, alertColor, alertDetails]);

  const rankTraces = useMemo(() => {
    const series = rankHistory?.rankSeries || {};
    const months = rankHistory?.months || [];
    const rankedByMonth = new Map();
    for (const month of months) {
      const rows = fundNames
        .map((name) => {
          const point = (series[name] || []).find((p) => p.month === month);
          return point && typeof point.momPct === "number" ? { name, momPct: point.momPct } : null;
        })
        .filter(Boolean)
        .sort((a, b) => b.momPct - a.momPct || a.name.localeCompare(b.name));
      let rank = 0;
      let prev = null;
      const monthRanks = new Map();
      rows.forEach((row) => {
        if (prev === null || row.momPct !== prev) rank += 1;
        prev = row.momPct;
        monthRanks.set(row.name, rank);
      });
      rankedByMonth.set(month, monthRanks);
    }

    return fundNames.map((name, idx) => {
      const pts = (series[name] || [])
        .map((p) => ({ ...p, rank: rankedByMonth.get(p.month)?.get(name) }))
        .filter((p) => typeof p.rank === "number");
      return {
        type: "scatter",
        mode: "lines+markers+text",
        name,
        x: pts.map((p) => p.month),
        y: pts.map((p) => p.rank),
        text: pts.map((p) => `${p.rank}`),
        textposition: "top center",
        textfont: { size: 9, color: seriesColor(name, idx) },
        cliponaxis: false,
        line: { width: 1.8, color: seriesColor(name, idx) },
        marker: { size: 5, color: seriesColor(name, idx) },
        opacity: 0.85,
        customdata: pts.map((p) => p.momPct),
        hovertemplate:
          "<b>" + name + "</b><br>%{x} · Rank #%{y} (%{customdata:+.2f}%)" + alertHover(name) + "<extra></extra>",
      };
    });
  }, [rankHistory, fundNames, palette, alertNames, alertColor, alertDetails]);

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
                ? "Add and save your mutual funds to unlock Category Allocation, SIP breakdown, and historical analytics."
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
          <span className="stat-label">{sipPeriodLabel} SIP Value ({formatINR(sipMonthly)}/mo each)</span>
          <span className="stat-value">{formatINR(sipSim.totalVal)}</span>
          <span className="stat-sub">
            Invested {formatINR(sipSim.totalInv)} ({sipSim.rows.length} funds)
          </span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">{sipPeriodLabel} Net SIP Gain</span>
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
          <div className="card-head alloc-head">
            <div>
              <h3>{allocBy === "amc" ? "AMC Allocation" : "Category Allocation"}</h3>
              <span className="card-head-meta">
                {selectedCategoryGroup
                  ? `${selectedCategoryGroup.label} · ${selectedCategoryGroup.count} ${
                      selectedCategoryGroup.count === 1 ? "fund" : "funds"
                    } · click again to clear`
                  : `Click a${allocBy === "amc" ? "n" : ""} ${allocUnit} to see its funds`}
              </span>
            </div>
            <div className="segmented" role="group" aria-label="Allocation breakdown">
              <button
                type="button"
                className={`seg-btn ${allocBy === "category" ? "active" : ""}`}
                onClick={() => {
                  setAllocBy("category");
                  setSelectedCategory(null);
                }}
              >
                Category
              </button>
              <button
                type="button"
                className={`seg-btn ${allocBy === "amc" ? "active" : ""}`}
                onClick={() => {
                  setAllocBy("amc");
                  setSelectedCategory(null);
                }}
              >
                AMC
              </button>
            </div>
          </div>
          <div className="surface-padded">
            <PlotlyChart
              data={[
                {
                  type: "pie",
                  hole: 0.68,
                  sort: false,
                  direction: "clockwise",
                  rotation: 0,
                  labels: allocationBreakdown.labels,
                  values: allocationBreakdown.values,
                  pull: allocationBreakdown.labels.map((label) =>
                    selectedCategory === label ? 0.06 : 0
                  ),
                  marker: {
                    colors: allocationBreakdown.labels.map((label, i) => {
                      const color = palette[Math.min(palette.length - 1, i * 2)];
                      if (!selectedCategory || selectedCategory === label) return color;
                      return theme === "dark" ? "rgba(224,231,255,0.22)" : "rgba(67,56,202,0.22)";
                    }),
                    line: { color: theme === "dark" ? "#111113" : "#ffffff", width: 2 },
                  },
                  textinfo: allocCompact ? "none" : "value+percent",
                  textposition: "auto",
                  textfont: { size: 10.5 },
                  customdata: allocationBreakdown.labels.map((label) =>
                    selectedCategory === label
                      ? "Click again to clear"
                      : selectedCategory
                      ? `Click to switch ${allocUnit}`
                      : "Click to see funds"
                  ),
                  hovertemplate: "<b>%{label}</b><br>%{value} funds (%{percent})<br>%{customdata}<extra></extra>",
                },
              ]}
              layout={{
                showlegend: true,
                legend: allocCompact
                  ? {
                      orientation: "h",
                      x: 0.5,
                      xanchor: "center",
                      y: -0.08,
                      font: { size: 11 },
                      itemclick: false,
                      itemdoubleclick: false,
                    }
                  : {
                      orientation: "v",
                      x: 1.02,
                      y: 0.5,
                      font: { size: 11.5 },
                      itemclick: false,
                      itemdoubleclick: false,
                    },
                margin: allocCompact
                  ? { t: 12, r: 12, b: Math.max(118, allocationBreakdown.labels.length * 18), l: 12 }
                  : { t: 14, r: 168, b: 14, l: 14 },
                annotations: [
                  {
                    text: selectedCategoryGroup
                      ? `<b>${selectedCategoryGroup.count}</b><br>in ${allocUnit}`
                      : `<b>${investedMeta.length}</b><br>funds`,
                    showarrow: false,
                    font: { size: 14, color: accentPrimary },
                  },
                ],
              }}
              onPointClick={(point) => {
                if (!point?.label) return;
                setSelectedCategory((current) => (current === point.label ? null : point.label));
              }}
              style={{
                height: allocCompact
                  ? `${Math.max(430, 250 + allocationBreakdown.labels.length * 20)}px`
                  : "290px",
              }}
            />
          </div>
          {selectedCategoryGroup ? (
            <div className="alloc-drill">
              <button
                type="button"
                className="alloc-drill-back"
                onClick={() => setSelectedCategory(null)}
              >
                <ChevronLeft size={14} /> Clear selection
              </button>
              {selectedCategoryGroup.funds.map((fund) => {
                const isPos = (fund.selectedVal ?? 0) >= 0;
                const alert = fundAlertTone({
                  fund,
                  navPoints: findNavSeries(rankHistory?.navSeries, fund.name),
                  lossValue: fund.selectedVal,
                });
                return (
                  <button
                    key={fund.name}
                    type="button"
                    className="alloc-drill-row"
                    onClick={() => setSelectedFund(fund)}
                  >
                    <span className={`fund-title ${alert ? "neg" : ""}`} title={fund.name}>
                      {fund.name}
                    </span>
                    <span className={`num ret-val ${fund.selectedVal == null ? "muted" : isPos ? "pos" : "neg"}`}>
                      {formatPct(fund.selectedVal)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="surface">
          <div className="card-head sip-card-head">
            <div>
              <h3>
                {sipPeriodLabel} SIP Breakdown
                {sipSim.rows.length > 10 ? " · Top 10" : ""}
              </h3>
              <span className="card-head-meta">Actual historical AMFI SIP returns</span>
            </div>
            <div className="sip-controls">
              <select
                className="select-clean"
                value={sipPeriod.idx}
                onChange={(e) => setSipPeriodIndex(Number(e.target.value))}
                aria-label="SIP period"
              >
                {SIP_PERIODS.map((period) => (
                  <option key={period.idx} value={period.idx}>
                    {PERIOD_SHORT[period.idx]}
                  </option>
                ))}
              </select>
              <select
                className="select-clean"
                value={sipMonthly}
                onChange={(e) => setSipMonthly(Number(e.target.value))}
                aria-label="Monthly SIP amount"
              >
                <option value={5000}>₹5,000 / mo</option>
                <option value={10000}>₹10,000 / mo</option>
                <option value={25000}>₹25,000 / mo</option>
                <option value={50000}>₹50,000 / mo</option>
              </select>
            </div>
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
                    <td className={`fund-title ${alertNames.has(r.name) ? "neg" : ""}`}>{r.name}</td>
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
                {tab === "rolling" && "1-year rolling lumpsum return from weekly NAV"}
                {tab === "rebased" && "3-Year operational NAV indexed to 100"}
                {tab === "heatmap" && "Trailing 12-month Month-over-Month NAV returns"}
                {tab === "risk" && `12M monthly volatility vs. ${metricLabel} (${periodLabel})`}
                {tab === "rank" && "Trailing 12-month MoM growth dense rank (#1 at top)"}
                {` · red = ${periodLabel} ${metricLabel} below 0, or lumpsum risk-to-reward below ${WEAK_RISK_REWARD.toFixed(2)}`}
              </span>
            </div>

            <div className="segmented">
              <button
                type="button"
                className={`seg-btn ${tab === "rolling" ? "active" : ""}`}
                onClick={() => setTab("rolling")}
              >
                Rolling 1Y
              </button>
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
            {tab === "rolling" && (
              rollingTraces.length === 0 ? (
                <div className="muted">
                  Data not available. Rolling 1Y needs about a year of weekly NAV history.
                </div>
              ) : (
                <PlotlyChart
                  data={rollingTraces}
                  layout={{
                    yaxis: { title: "Rolling 1Y return (%)", ticksuffix: "%", zeroline: true },
                    legend: { orientation: "h", y: -0.22 },
                    margin: { t: 14, r: 44, b: 96, l: 54 },
                  }}
                  style={{ height: "400px" }}
                />
              )
            )}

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
                        <td
                          className={`fund-title ${alertNames.has(row.name) ? "neg" : ""}`}
                          title={alertDetails.get(row.name)?.reason || undefined}
                        >
                          {row.name}
                        </td>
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
                            v >= 0
                              ? theme === "dark"
                                ? `rgba(74, 222, 128, ${alpha})`
                                : `rgba(21, 122, 58, ${alpha})`
                              : theme === "dark"
                                ? `rgba(248, 113, 113, ${alpha})`
                                : `rgba(180, 35, 24, ${alpha})`;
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
                    textfont: {
                      size: 9.5,
                      color: riskPoints.map((p, i) =>
                        alertNames.has(p.name) || p.ret < 0 ? alertColor : palette[i % palette.length]
                      ),
                    },
                    cliponaxis: false,
                    marker: {
                      size: 12,
                      color: riskPoints.map((p, i) =>
                        alertNames.has(p.name) || p.ret < 0 ? alertColor : palette[i % palette.length]
                      ),
                      line: { width: 1.5, color: theme === "dark" ? "#09090b" : "#ffffff" },
                    },
                    customdata: riskPoints.map((p) => [
                      p.name,
                      p.cat,
                      alertDetails.get(p.name)?.reason ? `<br>Red: ${alertDetails.get(p.name).reason}` : "",
                    ]),
                    hovertemplate:
                      "<b>%{customdata[0]}</b><br>%{customdata[1]}<br>Volatility: %{x:.2f}%<br>Return: %{y:+.2f}%{customdata[2]}<extra></extra>",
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
