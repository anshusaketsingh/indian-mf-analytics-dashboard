import React, { useEffect, useRef, useState } from "react";
import { Search, SlidersHorizontal, RotateCcw } from "lucide-react";
import { useFilters } from "../state/FiltersContext";
import { METRICS, PERIOD_SHORT } from "../lib/fundLogic";

const ALL_PLANS = ["Direct", "ETF", "Regular"];
const ALL_PLAN_TYPES = ["Growth", "IDCW", "Bonus", "Others"];

/**
 * Minimal single-row control bar:
 *  - Left: Metric switcher + Horizon pills
 *  - Right: Compact search + Filters popover (Plan, Option, Min Age, Reset)
 */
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

  const [openPop, setOpenPop] = useState(false);
  const popRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (popRef.current && !popRef.current.contains(e.target)) {
        setOpenPop(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const toggleItem = (list, setter, item) => {
    if (list.includes(item)) {
      if (list.length === 1) return;
      setter(list.filter((x) => x !== item));
    } else {
      setter([...list, item]);
    }
  };

  const resetFilters = () => {
    setPeriodIndex(3);
    setMetricKey("xirr");
    setInvestmentPlans(["Direct", "ETF"]);
    setPlanTypes(["Growth"]);
    setMinAgeMonths(7);
    setSearchQuery("");
  };

  return (
    <section className="control-bar">
      <div className="control-left">
        <div className="segmented" role="group" aria-label="Return Metric">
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

        <div className="segmented" role="group" aria-label="Time Horizon">
          {PERIOD_SHORT.map((p, idx) => (
            <button
              key={p}
              type="button"
              className={`seg-btn ${periodIndex === idx ? "active" : ""}`}
              onClick={() => setPeriodIndex(idx)}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      <div className="control-right">
        <div className="search-box">
          <Search size={14} />
          <input
            type="text"
            className="search-input"
            placeholder="Search funds..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="filter-popover-wrap" ref={popRef}>
          <button
            type="button"
            className="btn"
            onClick={() => setOpenPop((v) => !v)}
          >
            <SlidersHorizontal size={14} />
            Filters
          </button>

          {openPop && (
            <div className="filter-popover">
              <div className="pop-section">
                <label>Investment Plan</label>
                <div className="chip-row">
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
              </div>

              <div className="pop-section">
                <label>Plan Option</label>
                <div className="chip-row">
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
              </div>

              <div className="pop-section">
                <label>Minimum Fund Age (Months)</label>
                <input
                  type="number"
                  min={0}
                  max={240}
                  className="num-clean"
                  style={{ width: "100%" }}
                  value={minAgeMonths}
                  onChange={(e) => setMinAgeMonths(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>

              <button
                type="button"
                className="btn"
                style={{ justifyContent: "center" }}
                onClick={() => {
                  resetFilters();
                  setOpenPop(false);
                }}
              >
                <RotateCcw size={13} /> Reset to Defaults
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
