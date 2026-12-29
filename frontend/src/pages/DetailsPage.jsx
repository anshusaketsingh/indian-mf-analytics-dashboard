import React, { useMemo, useState } from "react";
import { Download, Star, ArrowUpDown } from "lucide-react";
import { useFilters } from "../state/FiltersContext";
import {
  METRICS,
  PERIOD_SHORT,
  exportRowsToCsv,
  formatNav,
  formatPct,
  rankFunds,
} from "../lib/fundLogic";

const PAGE_SIZE = 50;

export default function DetailsPage() {
  const {
    filteredFunds,
    periodIndex,
    metricKey,
    investedSet,
    toggleInvested,
    setSelectedFund,
  } = useFilters();

  const [assetClassFilter, setAssetClassFilter] = useState("All");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [fundHouseFilter, setFundHouseFilter] = useState("All");
  const [investedOnly, setInvestedOnly] = useState(false);
  const [sortCol, setSortCol] = useState("selected"); // 'selected' | 'name' | 'nav' | 'age' | 'p0'..'p7'
  const [sortDir, setSortDir] = useState("desc");
  const [page, setPage] = useState(1);

  const metricLabel = METRICS.find((m) => m.key === metricKey)?.label || "SIP XIRR";

  const filterOptions = useMemo(() => {
    const ac = new Set();
    const cat = new Set();
    const fh = new Set();
    for (const f of filteredFunds) {
      ac.add(f.ac);
      cat.add(f.cat);
      fh.add(f.fh);
    }
    return {
      assetClasses: ["All", ...Array.from(ac).sort()],
      categories: ["All", ...Array.from(cat).sort()],
      fundHouses: ["All", ...Array.from(fh).sort()],
    };
  }, [filteredFunds]);

  const rankedRows = useMemo(() => {
    const sub = filteredFunds.filter((f) => {
      if (assetClassFilter !== "All" && f.ac !== assetClassFilter) return false;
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
      if (sortCol === "age") return ((a.ageM ?? -1) - (b.ageM ?? -1)) * dir;
      if (sortCol.startsWith("p")) {
        const idx = Number(sortCol.slice(1));
        const av = a.metricValues[idx] ?? -50000;
        const bv = b.metricValues[idx] ?? -50000;
        return (av - bv) * dir;
      }
      const av = a.selectedVal ?? -50000;
      const bv = b.selectedVal ?? -50000;
      return (av - bv) * dir;
    });

    return ranked;
  }, [
    filteredFunds,
    assetClassFilter,
    categoryFilter,
    fundHouseFilter,
    investedOnly,
    metricKey,
    periodIndex,
    investedSet,
    sortCol,
    sortDir,
  ]);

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
      <div className="card details-controls">
        <div className="details-filters">
          <div className="filter-group">
            <label className="filter-label">Asset Class</label>
            <select
              className="select-input"
              value={assetClassFilter}
              onChange={(e) => {
                setAssetClassFilter(e.target.value);
                setPage(1);
              }}
            >
              {filterOptions.assetClasses.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group">
            <label className="filter-label">Fund Category</label>
            <select
              className="select-input"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
            >
              {filterOptions.categories.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group">
            <label className="filter-label">Fund House (AMC)</label>
            <select
              className="select-input"
              value={fundHouseFilter}
              onChange={(e) => {
                setFundHouseFilter(e.target.value);
                setPage(1);
              }}
            >
              {filterOptions.fundHouses.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-group checkbox-group">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={investedOnly}
                onChange={(e) => {
                  setInvestedOnly(e.target.checked);
                  setPage(1);
                }}
              />
              Invested Only
            </label>
          </div>
        </div>

        <div className="details-actions">
          <span className="muted-text">
            Showing <strong>{rankedRows.length.toLocaleString()}</strong> funds ({metricLabel})
          </span>
          <button
            type="button"
            className="primary-btn"
            onClick={() => exportRowsToCsv(rankedRows, metricLabel)}
          >
            <Download size={14} /> Export CSV
          </button>
        </div>
      </div>

      <div className="card">
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 52 }}>Rank</th>
                <th className="sortable" onClick={() => handleSort("name")}>
                  Mutual Fund <ArrowUpDown size={12} />
                </th>
                <th>Category</th>
                <th className="sortable" onClick={() => handleSort("age")}>
                  Age <ArrowUpDown size={12} />
                </th>
                <th className="num sortable" onClick={() => handleSort("nav")}>
                  NAV <ArrowUpDown size={12} />
                </th>
                {PERIOD_SHORT.map((p, idx) => (
                  <th
                    key={p}
                    className={`num sortable ${idx === periodIndex ? "active-col" : ""}`}
                    onClick={() => handleSort(`p${idx}`)}
                  >
                    {p} <ArrowUpDown size={11} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr
                  key={`${r.id}-${r.name}`}
                  className={r.isInvested ? "invested-row" : ""}
                  onClick={() => setSelectedFund(r)}
                >
                  <td className="rank-cell">
                    <span className={`rank-pill ${r.rank <= 3 ? "top3" : ""}`}>{r.rank}</span>
                  </td>
                  <td className="fund-name-cell">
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
                      <div className="fund-name-text">{r.name}</div>
                      <div className="fund-sub-text">
                        {r.fh} • {r.ip} ({r.pt})
                      </div>
                    </div>
                  </td>
                  <td className="muted-cell">{r.cat}</td>
                  <td className="muted-cell">{r.age}</td>
                  <td className="num">{formatNav(r.nav)}</td>
                  {r.metricValues.map((v, idx) => (
                    <td
                      key={idx}
                      className={`num ${idx === periodIndex ? "active-col" : ""} ${
                        v === null ? "muted-cell" : v >= 0 ? "pos" : "neg"
                      }`}
                    >
                      {formatPct(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="pagination">
          <button
            type="button"
            className="reset-btn"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Previous
          </button>
          <span className="muted-text">
            Page <strong>{safePage}</strong> of <strong>{totalPages}</strong>
          </span>
          <button
            type="button"
            className="reset-btn"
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
