import React, { useMemo } from "react";
import { useSessionState } from "../lib/useSessionState";
import { Download, Star, ArrowUpDown, X } from "lucide-react";
import PlotlyChart from "../components/PlotlyChart";
import { findNavSeries, fundAlertTone } from "../lib/fundScore";
import { useFilters } from "../state/FiltersContext";
import {
  METRICS,
  PERIOD_SHORT,
  exportRowsToCsv,
  formatNav,
  formatPct,
  getMetricValue,
  rankFunds,
} from "../lib/fundLogic";

const PAGE_SIZE = 40;
const COMPARE_LIGHT = ["#1e1b4b", "#4338ca", "#818cf8", "#c7d2fe"];
const COMPARE_DARK = ["#e0e7ff", "#a5b4fc", "#6366f1", "#3730a3"];
const DISPLAY_PERIODS = [
  { label: "6M", idx: 2 },
  { label: "1Y", idx: 3 },
  { label: "3Y", idx: 4 },
  { label: "5Y", idx: 5 },
  { label: "10Y", idx: 6 },
];

export default function DetailsPage() {
  const {
    filteredFunds,
    periodIndex,
    metricKey,
    investedSet,
    toggleInvested,
    setSelectedFund,
    theme,
    rankHistory,
  } = useFilters();

  const compareColors = theme === "dark" ? COMPARE_DARK : COMPARE_LIGHT;
  const alertColor = theme === "dark" ? "#f87171" : "#b42318";
  const isAlert = (fund) =>
    fundAlertTone({
      fund,
      navPoints: findNavSeries(rankHistory?.navSeries, fund?.name),
      lossValue: fund?.selectedVal ?? getMetricValue(fund, metricKey, periodIndex),
    });

  const [categoryFilter, setCategoryFilter] = useSessionState("imf_screener_category", "All");
  const [fundHouseFilter, setFundHouseFilter] = useSessionState("imf_screener_amc", "All");
  const [investedOnly, setInvestedOnly] = useSessionState("imf_screener_invested_only", false);
  const [sortCol, setSortCol] = useSessionState("imf_screener_sort_col", "selected");
  const [sortDir, setSortDir] = useSessionState("imf_screener_sort_dir", "desc");
  const [page, setPage] = useSessionState("imf_screener_page", 1);

  const [compareIds, setCompareIds] = useSessionState("imf_screener_compare_ids", []);
  const [showCompare, setShowCompare] = useSessionState("imf_screener_show_compare", false);

  const metricLabel = METRICS.find((m) => m.key === metricKey)?.label || "SIP XIRR";

  const filterOptions = useMemo(() => {
    const cat = new Set();
    const fh = new Set();
    for (const f of filteredFunds) {
      cat.add(f.cat);
      fh.add(f.fh);
    }
    return {
      categories: ["All", ...Array.from(cat).sort()],
      fundHouses: ["All", ...Array.from(fh).sort()],
    };
  }, [filteredFunds]);

  const rankedRows = useMemo(() => {
    const sub = filteredFunds.filter((f) => {
      if (categoryFilter !== "All" && f.cat !== categoryFilter) return false;
      if (fundHouseFilter !== "All" && f.fh !== fundHouseFilter) return false;
      if (investedOnly && !investedSet.has(f.name)) return false;
      return true;
    });

    const ranked = rankFunds(sub, metricKey, periodIndex, investedSet).map((r) => ({
      ...r,
      metricValues: r[metricKey] || [],
    }));

    const dir = sortDir === "asc" ? 1 : -1;
    ranked.sort((a, b) => {
      if (sortCol === "name") return a.name.localeCompare(b.name) * dir;
      if (sortCol === "nav") return ((a.nav ?? -1) - (b.nav ?? -1)) * dir;
      if (sortCol.startsWith("p")) {
        const idx = Number(sortCol.slice(1));
        return ((a.metricValues[idx] ?? -50000) - (b.metricValues[idx] ?? -50000)) * dir;
      }
      return ((a.selectedVal ?? -50000) - (b.selectedVal ?? -50000)) * dir;
    });
    return ranked;
  }, [
    filteredFunds,
    categoryFilter,
    fundHouseFilter,
    investedOnly,
    metricKey,
    periodIndex,
    investedSet,
    sortCol,
    sortDir,
  ]);

  const compareFunds = useMemo(() => {
    const byId = new Map(filteredFunds.map((f) => [f.id, f]));
    return compareIds.map((id) => byId.get(id)).filter(Boolean);
  }, [compareIds, filteredFunds]);

  const toggleCompare = (id) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) {
        const next = prev.filter((x) => x !== id);
        if (next.length === 0) setShowCompare(false);
        return next;
      }
      if (prev.length >= 4) return prev;
      return [...prev, id];
    });
  };

  const totalPages = Math.max(1, Math.ceil(rankedRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = rankedRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleSort = (col) => {
    if (sortCol === col) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortCol(col);
      setSortDir(col === "name" ? "asc" : "desc");
    }
    setPage(1);
  };

  return (
    <div className="page-stack">
      {/* Clean Single-Row Screener Toolbar */}
      <div className="control-bar">
        <div className="control-left">
          <select
            className="select-clean"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="All">All Categories</option>
            {filterOptions.categories.slice(1).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            className="select-clean"
            value={fundHouseFilter}
            onChange={(e) => {
              setFundHouseFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="All">All AMCs</option>
            {filterOptions.fundHouses.slice(1).map((fh) => (
              <option key={fh} value={fh}>
                {fh}
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`chip ${investedOnly ? "active" : ""}`}
            onClick={() => {
              setInvestedOnly((v) => !v);
              setPage(1);
            }}
          >
            ★ Invested Only
          </button>
        </div>

        <div className="control-right">
          <span className="section-sub">
            {rankedRows.length.toLocaleString()} funds
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => exportRowsToCsv(rankedRows, metricLabel)}
          >
            <Download size={13} /> CSV
          </button>
        </div>
      </div>

      {/* Minimal Compare Tray */}
      {compareFunds.length > 0 && (
        <div className="compare-bar">
          <div className="chip-row">
            <strong style={{ fontSize: 12.5 }}>Compare ({compareFunds.length}/4):</strong>
            {compareFunds.map((f) => (
              <span key={f.id} className="chip">
                {f.name}
                <button
                  type="button"
                  onClick={() => toggleCompare(f.id)}
                  style={{ border: "none", background: "none", cursor: "pointer", padding: 0, display: "inline-flex", color: "inherit" }}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
          <div className="control-right">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setCompareIds([]);
                setShowCompare(false);
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowCompare((s) => !s)}
            >
              {showCompare ? "Hide Chart" : "Compare"}
            </button>
          </div>
        </div>
      )}

      {showCompare && compareFunds.length > 0 && (
        <div className="surface surface-padded">
          <div className="section-head">
            <h3>{metricLabel} Comparison</h3>
            <span className="section-sub">1M through 20Y</span>
          </div>
          <PlotlyChart
            data={compareFunds.map((f, idx) => ({
              type: "bar",
              name: f.name,
              x: PERIOD_SHORT,
              y: (f[metricKey] || []).map((v) => v ?? null),
              text: (f[metricKey] || []).map((v) =>
                v !== null && v !== undefined ? `${v > 0 ? "+" : ""}${v.toFixed(1)}%` : ""
              ),
              textposition: "outside",
              textfont: { size: 9.5 },
              cliponaxis: false,
              marker: {
                color: isAlert(f) ? alertColor : compareColors[idx % compareColors.length],
              },
              hovertemplate: "<b>" + f.name + "</b><br>%{x}: %{y:.2f}%<extra></extra>",
            }))}
            layout={{
              barmode: "group",
              yaxis: { ticksuffix: "%" },
              legend: { orientation: "h", y: -0.2 },
              margin: { t: 26, r: 16, b: 64, l: 48 },
            }}
            style={{ height: "290px" }}
          />
        </div>
      )}

      {/* Spacious Screener Table (key horizons only; click row for full drawer) */}
      <div className="surface">
        <div className="table-scroll">
          <table className="fin-table">
            <thead>
              <tr>
                <th style={{ width: 34 }} />
                <th style={{ width: 46 }}>#</th>
                <th className="sortable" onClick={() => handleSort("name")}>
                  Mutual Fund <ArrowUpDown size={11} />
                </th>
                <th>Category</th>
                <th className="num sortable" onClick={() => handleSort("nav")}>
                  NAV <ArrowUpDown size={11} />
                </th>
                {DISPLAY_PERIODS.map((p) => (
                  <th
                    key={p.label}
                    className="num sortable"
                    onClick={() => handleSort(`p${p.idx}`)}
                    style={
                      p.idx === periodIndex
                        ? { color: "var(--text)", textDecoration: "underline", textUnderlineOffset: 4 }
                        : undefined
                    }
                  >
                    {p.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => {
                const isChecked = compareIds.includes(r.id);
                return (
                  <tr
                    key={`${r.id}-${r.name}`}
                    className={r.isInvested ? "is-invested" : ""}
                    onClick={() => setSelectedFund(r)}
                  >
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={!isChecked && compareIds.length >= 4}
                        onChange={() => toggleCompare(r.id)}
                        style={{ cursor: "pointer" }}
                      />
                    </td>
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
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleInvested(r.name);
                          }}
                        >
                          <Star size={13} fill={r.isInvested ? "currentColor" : "none"} />
                        </button>
                        <div>
                          <div className={`fund-title ${isAlert(r) ? "neg" : ""}`}>{r.name}</div>
                          <div className="fund-meta">
                            {r.fh} · {r.age}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="muted">{r.cat}</td>
                    <td className="num">{formatNav(r.nav)}</td>
                    {DISPLAY_PERIODS.map((p) => {
                      const v = r.metricValues[p.idx];
                      return (
                        <td
                          key={p.label}
                          className={`num ret-val ${
                            v === null || v === undefined ? "muted" : v >= 0 ? "pos" : "neg"
                          }`}
                        >
                          {formatPct(v)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="pager">
          <button
            type="button"
            className="btn"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Previous
          </button>
          <span>
            Page <strong>{safePage}</strong> of <strong>{totalPages}</strong>
          </span>
          <button
            type="button"
            className="btn"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
