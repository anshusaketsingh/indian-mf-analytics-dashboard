import React from "react";
import { Search, SlidersHorizontal, RotateCcw } from "lucide-react";
import { useFilters } from "../state/FiltersContext";
import { METRICS, PERIODS } from "../lib/fundLogic";

const ALL_PLANS = ["Direct", "ETF", "Regular"];
const ALL_PLAN_TYPES = ["Growth", "IDCW", "Bonus", "Others"];

export default function FilterBar() {
  const {
    periodIndex,
    setPeriodIndex,
    metricKey,
    setMetricKey,
    investmentPlans,
    setInvestmentPlans,
    planTypes,
    setPlanTypes,
    minAgeMonths,
    setMinAgeMonths,
    searchQuery,
    setSearchQuery,
  } = useFilters();

  const toggleItem = (list, setter, item) => {
    if (list.includes(item)) {
      if (list.length === 1) return; // keep at least one selected
      setter(list.filter((x) => x !== item));
    } else {
      setter([...list, item]);
    }
  };

  const resetFilters = () => {
    setPeriodIndex(3); // 1 Year
    setMetricKey("xirr"); // SIP XIRR
    setInvestmentPlans(["Direct", "ETF"]);
    setPlanTypes(["Growth"]);
    setMinAgeMonths(7);
    setSearchQuery("");
  };

  return (
    <section className="filter-bar card">
      <div className="filter-row">
        <div className="filter-group">
          <label className="filter-label">Return Metric</label>
          <div className="segmented">
            {METRICS.map((m) => (
              <button
                key={m.key}
                type="button"
                className={`seg-btn ${metricKey === m.key ? "active" : ""}`}
                onClick={() => setMetricKey(m.key)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <label className="filter-label">Time Period</label>
          <select
            className="select-input"
            value={periodIndex}
            onChange={(e) => setPeriodIndex(Number(e.target.value))}
          >
            {PERIODS.map((p, idx) => (
              <option key={p} value={idx}>
                {p}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-group">
          <label className="filter-label">Min Age (Months)</label>
          <input
            type="number"
            min={0}
            max={240}
            className="num-input"
            value={minAgeMonths}
            onChange={(e) => setMinAgeMonths(Math.max(0, Number(e.target.value) || 0))}
          />
        </div>

        <div className="filter-group search-group">
          <label className="filter-label">Search Funds / AMC / Category</label>
          <div className="search-wrap">
            <Search size={15} className="search-icon" />
            <input
              type="text"
              className="text-input"
              placeholder="e.g. Parag Parikh, HDFC, Small Cap..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="filter-row secondary-row">
        <div className="pill-filter">
          <span className="pill-title">
            <SlidersHorizontal size={13} /> Plan:
          </span>
          {ALL_PLANS.map((p) => (
            <button
              key={p}
              type="button"
              className={`chip ${investmentPlans.includes(p) ? "active" : ""}`}
              onClick={() => toggleItem(investmentPlans, setInvestmentPlans, p)}
            >
              {p}
            </button>
          ))}
        </div>

        <div className="pill-filter">
          <span className="pill-title">Option:</span>
          {ALL_PLAN_TYPES.map((pt) => (
            <button
              key={pt}
              type="button"
              className={`chip ${planTypes.includes(pt) ? "active" : ""}`}
              onClick={() => toggleItem(planTypes, setPlanTypes, pt)}
            >
              {pt}
            </button>
          ))}
        </div>

        <button type="button" className="reset-btn" onClick={resetFilters}>
          <RotateCcw size={13} /> Reset Defaults
        </button>
      </div>
    </section>
  );
}
