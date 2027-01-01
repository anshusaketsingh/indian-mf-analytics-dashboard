import React, { useEffect, useMemo, useRef, useState } from "react";
import { Upload, Download, Trash2, Lock, ChevronDown } from "lucide-react";
import PlotlyChart from "../components/PlotlyChart";
import StatementImportPanel from "../components/StatementImportPanel";
import CapitalGainsImportPanel from "../components/CapitalGainsImportPanel";
import { useAuth } from "../state/AuthContext";
import { useFilters } from "../state/FiltersContext";
import { useCas } from "../state/CasContext";
import { useSessionState } from "../lib/useSessionState";
import { enrichHoldingsWithCatalog, keepHoldingsWithInvestment } from "../lib/cdslParser";
import { parseStatementPdf } from "../lib/statementParser";
import { parseCgsExcel } from "../lib/cgsParser";
import {
  exitPlanForHolding,
  findNavSeries,
  fundAlertTone,
  isCashLikeCategory,
  isWeakRiskReward,
  pickSwitchTargets,
  rankExitPriority,
  scoreFund,
} from "../lib/fundScore";

const AMC_GREYS_LIGHT = [
  "#27272a",
  "#3f3f46",
  "#52525b",
  "#71717a",
  "#a1a1aa",
  "#c4c4ca",
  "#dcdfe4",
];

const AMC_GREYS_DARK = [
  "#e4e4e7",
  "#c4c4ca",
  "#a1a1aa",
  "#71717a",
  "#52525b",
  "#3f3f46",
  "#2c2c31",
];

function parseSipMonthsActive(desc) {
  const s = String(desc || "");
  // Match "Instalment 28/906", "Instalment 4/361", or "(4/4)", "(8/8)"
  const instMatch = s.match(/instalment\s+(\d+)\s*\/\s*\d+/i);
  if (instMatch) return Math.max(1, Number(instMatch[1]));
  const parenMatch = s.match(/\((\d+)\s*\/\s*\d+\)/);
  if (parenMatch) return Math.max(1, Number(parenMatch[1]));
  return 12; // fallback for recurring SIP without instalment counter
}

function shortAmcName(fh) {
  return String(fh || "Other")
    .replace(/\s*Mutual\s*Fund$/i, "")
    .replace(/\s*Asset\s*Management.*$/i, "")
    .replace(/\s*Capital.*$/i, "")
    .trim();
}
const MILESTONES = [
  5e5, 10e5, 15e5, 25e5, 50e5, 75e5, 1e7, 1.5e7, 2e7, 3e7, 5e7, 10e7,
];

function inr(val, compact = true) {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  const sign = val < 0 ? "-" : "";
  const abs = Math.abs(val);
  if (compact) {
    if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
    if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
    if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)}K`;
    return `${sign}₹${Math.round(abs)}`;
  }
  return `${sign}₹${Math.round(abs).toLocaleString("en-IN")}`;
}

function milestoneLabel(val) {
  if (val >= 1e7) {
    const cr = val / 1e7;
    return `₹${Number.isInteger(cr) ? cr : cr.toFixed(1)} Cr`;
  }
  return `₹${Math.round(val / 1e5)} L`;
}

function pct(val, digits = 1) {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `${val > 0 ? "+" : ""}${val.toFixed(digits)}%`;
}

function holdingCagr(fund) {
  if (typeof fund?.cagr?.[4] === "number" && Number.isFinite(fund.cagr[4])) {
    return { cagr: fund.cagr[4], cagr3Y: fund.cagr[4], cagrHorizon: "3Y" };
  }
  if (typeof fund?.cagr?.[3] === "number" && Number.isFinite(fund.cagr[3])) {
    return { cagr: fund.cagr[3], cagr3Y: null, cagrHorizon: "1Y" };
  }
  return { cagr: null, cagr3Y: null, cagrHorizon: null };
}

function cagrLabel(row) {
  if (row?.cagr == null || !Number.isFinite(row.cagr)) return "CAGR —";
  return `${row.cagrHorizon || "3Y"} CAGR ${pct(row.cagr)}`;
}

function verdictFor(returnPct) {
  if (returnPct >= 25) return { key: "star", label: "Top performer" };
  if (returnPct >= 10) return { key: "good", label: "Doing well" };
  if (returnPct >= 0) return { key: "flat", label: "Slow growth" };
  return { key: "loss", label: "In loss" };
}

/**
 * Estimates months to reach target given current corpus, monthly contribution, and annual return %.
 */
function monthsToTarget(current, target, monthlySip, annualReturnPct) {
  if (current >= target) return 0;
  const r = annualReturnPct / 100 / 12;
  if (monthlySip <= 0 && r <= 0) return null;
  let bal = current;
  for (let m = 1; m <= 360; m++) {
    bal = bal * (1 + r) + monthlySip;
    if (bal >= target) return m;
  }
  return null;
}

const CAS_MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseCasDate(value) {
  const text = String(value || "").trim();
  const numeric = text.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (numeric) return new Date(Number(numeric[3]), Number(numeric[2]) - 1, Number(numeric[1]));
  const named = text.match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);
  if (!named) return null;
  const month = CAS_MONTHS[named[2].toLowerCase()];
  if (month === undefined) return null;
  return new Date(Number(named[3]), month, Number(named[1]));
}

function recentStatementTransactions(casData) {
  const txs = casData?.transactions || [];
  const asOn = parseCasDate(casData?.meta?.asOnDate) || parseCasDate(casData?.meta?.periodTo);
  if (!asOn) return txs;
  const start = new Date(asOn);
  start.setDate(start.getDate() - 31);
  return txs.filter((tx) => {
    const date = parseCasDate(tx.date);
    return date && date >= start && date <= asOn;
  });
}

/**
 * Monthly SIP required to reach target from current corpus in N months at annualReturnPct.
 */
function monthlyNeeded(current, target, months, annualReturnPct) {
  if (current >= target || months <= 0) return 0;
  const r = annualReturnPct / 100 / 12;
  if (r === 0) return (target - current) / months;
  const growthFactor = Math.pow(1 + r, months);
  const futureCurrent = current * growthFactor;
  if (futureCurrent >= target) return 0;
  return (target - futureCurrent) / ((growthFactor - 1) / r);
}

/**
 * Corpus after N months of monthly contributions at annualReturnPct.
 */
function projectValue(current, monthlySip, months, annualReturnPct) {
  const r = annualReturnPct / 100 / 12;
  let bal = current;
  const steps = Math.max(0, months);
  for (let m = 1; m <= steps; m++) {
    bal = bal * (1 + r) + monthlySip;
  }
  return bal;
}

function growAmount(amount, months, annualReturnPct) {
  const principal = Number(amount) || 0;
  const steps = Math.max(0, months);
  if (!principal || steps === 0) return principal;
  const r = annualReturnPct / 100 / 12;
  return principal * Math.pow(1 + r, steps);
}

function formatDuration(months) {
  if (months <= 12) return `${months} mo`;
  const yrs = Math.floor(months / 12);
  const rem = months % 12;
  return rem > 0 ? `${yrs} yr ${rem} mo` : `${yrs} yr`;
}

function chartUnavailableHint(casData, chartName) {
  const source = casData?.meta?.source;
  const statementType = casData?.meta?.statementType;
  if (statementType === "summary" || source === "mfcentral") {
    return "Needs 12-month history from a CDSL CAS.";
  }
  return `${chartName} is not in this statement.`;
}

function ChartUnavailable({ hint, height = 290 }) {
  return (
    <div className="ci-chart-empty" style={{ minHeight: height }} role="status">
      <div className="ci-chart-empty-bars" aria-hidden="true">
        {[38, 52, 46, 61, 70, 58, 74, 67, 80, 73, 85, 90].map((barHeight, index) => (
          <span key={index} style={{ height: `${barHeight}%` }} />
        ))}
      </div>
      <strong>Data not available</strong>
      {hint ? <span className="ci-muted ci-small">{hint}</span> : null}
    </div>
  );
}

function MonthlyAmountInput({ value, onChange, label, suffix = "/ mo", max = 10000000 }) {
  const [draft, setDraft] = useState(String(Math.round(value)));

  useEffect(() => {
    setDraft(String(Math.round(value)));
  }, [value]);

  const apply = (raw) => {
    setDraft(raw);
    const digits = raw.replace(/[^\d]/g, "");
    if (digits === "") return;
    onChange(Math.min(max, Number(digits)));
  };

  return (
    <label className="ci-amount-edit">
      <span>₹</span>
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        value={draft}
        size={Math.max(5, draft.length)}
        onChange={(e) => apply(e.target.value)}
        onBlur={() => setDraft(String(Math.round(value)))}
      />
      {suffix ? <span>{suffix}</span> : null}
    </label>
  );
}

function UnitInput({ value, onChange, min, max, label }) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const apply = (raw) => {
    const digits = raw.replace(/[^\d]/g, "");
    if (digits === "") {
      setDraft("");
      return;
    }
    const next = Math.min(max, Math.max(min, Number(digits)));
    setDraft(String(next));
    onChange(next);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      className="ci-month-edit"
      value={draft}
      size={Math.max(2, draft.length)}
      onChange={(e) => apply(e.target.value)}
      onBlur={() => setDraft(String(value))}
    />
  );
}

function DurationInput({ months, onChange }) {
  const showYears = months > 12;
  const years = Math.floor(months / 12);
  const rem = months % 12;

  const setTotal = (next) => {
    onChange(Math.min(120, Math.max(1, next)));
  };

  if (!showYears) {
    return (
      <>
        <UnitInput
          key="months"
          value={months}
          min={1}
          max={120}
          label="Months at current monthly investment pace"
          onChange={setTotal}
        />
        mo
      </>
    );
  }

  return (
    <>
      <UnitInput
        key="years"
        value={years}
        min={0}
        max={10}
        label="Years at current monthly investment pace"
        onChange={(nextYears) => setTotal(nextYears * 12 + rem)}
      />
      yr
      <UnitInput
        key="remainder"
        value={rem}
        min={0}
        max={11}
        label="Extra months at current monthly investment pace"
        onChange={(nextRem) => setTotal(years * 12 + nextRem)}
      />
      mo
    </>
  );
}

function exportCsv(rows, asOn) {
  const head = [
    "Fund",
    "Category",
    "AMC",
    "Units",
    "Avg Buy NAV",
    "Statement NAV",
    "Invested",
    "Current Value",
    "Profit/Loss",
    "Return %",
    "CAGR",
    "Value of Rs 100",
    "Status",
  ];
  const esc = (v) => {
    const s = String(v ?? "");
    return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [head.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.name,
        r.category,
        r.amc,
        r.units.toFixed(3),
        r.avgNav ? r.avgNav.toFixed(2) : "",
        r.nav ? r.nav.toFixed(2) : "",
        r.invested.toFixed(2),
        r.value.toFixed(2),
        r.gain.toFixed(2),
        r.returnPct.toFixed(2),
        r.cagr != null && Number.isFinite(r.cagr) ? r.cagr.toFixed(2) : "",
        r.per100.toFixed(0),
        r.verdict.label,
      ]
        .map(esc)
        .join(",")
    );
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `investment_summary_${(asOn || "statement").replace(/\s+/g, "_")}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function CasInsightsPage() {
  const {
    user,
    watchlist,
    mergeWatchlistFunds,
    removeWatchlistFunds,
    replaceWatchlistFunds,
    signInAndSaveGuestSession,
    saving,
  } = useAuth();
  const { funds, investedSet, toggleInvested, setSelectedFund, theme, rankHistory } = useFilters();
  const {
    casData,
    setCasData,
    clearCasData,
    cgsData,
    setCgsData,
    clearCgsData,
    lastSyncResult,
    setLastSyncResult,
    cloudSyncing,
    cloudError,
    signInToSaveStatements,
  } = useCas();

  const fileInputRef = useRef(null);
  const cgsInputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState(null);
  const [pendingBuffer, setPendingBuffer] = useState(null);
  const [pendingFileName, setPendingFileName] = useState("");
  const [pdfPassword, setPdfPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [sortBy, setSortBy] = useSessionState("imf_cas_sort", "best"); // best | worst | biggest
  const [allocBy, setAllocBy] = useSessionState("imf_cas_alloc", "category"); // category | amc
  const [rankMetric, setRankMetric] = useSessionState("imf_cas_rank_metric", "returnPct"); // returnPct | gain | xirr3Y | cagr3Y
  const [showTx, setShowTx] = useSessionState("imf_cas_show_tx", false);
  const [showCgsSchemes, setShowCgsSchemes] = useSessionState("imf_cas_show_cgs", false);
  const [ltcgLimit, setLtcgLimit] = useSessionState("imf_cas_ltcg_limit", 125000); // 125000 (statutory) | 150000 (user target)
  const [selectedGoalOffset, setSelectedGoalOffset] = useSessionState("imf_cas_goal_offset", 0); // 0 = next milestone, 1 = milestone after
  const [expectedReturn, setExpectedReturn] = useSessionState("imf_cas_expected_return", 12);
  const [customMonths, setCustomMonths] = useSessionState("imf_cas_custom_months", null);
  const [customPace, setCustomPace] = useSessionState("imf_cas_custom_pace", null);
  const [lumpsum, setLumpsum] = useSessionState("imf_cas_lumpsum", 0);

  const dark = theme === "dark";
  const lineColor = dark ? "#d4d4d8" : "#27272a";
  const labelColor = dark ? "#a1a1aa" : "#52525b";

  /* ---------------- Upload & parsing ---------------- */
  const processPdfBuffer = async (buffer, fileName, password) => {
    setParsing(true);
    setParseError(null);
    setPasswordError("");
    const uploadUid = user?.uid || null;
    try {
      const parsed = await parseStatementPdf(buffer, password);
      if (!parsed.holdings.length && !parsed.monthlyValuation.length) {
        throw new Error(
          "Could not read this PDF. Upload a CDSL CAS, or a Summary or Detailed CAS from MF Central, CAMS, or KFintech."
        );
      }
      if ((user?.uid || null) !== uploadUid) {
        throw new Error("The signed-in account changed while this PDF was being read. Upload it again.");
      }
      if (casData && user) {
        const account = user.email || "this Google account";
        const replace = window.confirm(
          `Replace the CAS statement saved to ${account}? The current report will be overwritten.`
        );
        if (!replace) return;
      }
      parsed.fileName = fileName;
      const saved = setCasData(parsed, uploadUid);
      if (!saved) {
        throw new Error("The signed-in account changed while this PDF was being read. Upload it again.");
      }
      setPendingBuffer(null);
      setPdfPassword("");
      setCustomMonths(null);
      setCustomPace(null);
      setLumpsum(0);
      setLastSyncResult(null);
    } catch (err) {
      if (err?.name === "PasswordException") {
        setPendingBuffer(buffer);
        setPendingFileName(fileName);
        setPasswordError(
          password
            ? "Incorrect password. CDSL and DigiLocker files usually use PAN in UPPERCASE. MF Central / CAMS files use the password set when the statement was requested."
            : "This PDF is password-protected. Try PAN in UPPERCASE for CDSL / DigiLocker, or the password set on MF Central / CAMS."
        );
      } else {
        setParseError(err?.message || "Could not read this PDF.");
      }
    } finally {
      setParsing(false);
    }
  };

  const handleFile = async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setParseError("Please upload a PDF file.");
      return;
    }
    await processPdfBuffer(await file.arrayBuffer(), file.name);
  };

  const handleCgsFile = async (file) => {
    if (!file) return;
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      setParseError("Please upload a Capital Gains Excel file (.xlsx or .xls).");
      return;
    }
    setParseError(null);
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseCgsExcel(buf, file.name);
      if (!parsed.schemes.length && parsed.summary.ltcg === 0 && parsed.summary.stcg === 0) {
        throw new Error("Could not find Capital Gains summary or scheme tables in this Excel file.");
      }
      if (cgsData && user) {
        const account = user.email || "this Google account";
        const replace = window.confirm(
          `Replace the capital gains report saved to ${account}? The current report will be overwritten.`
        );
        if (!replace) return;
      }
      setCgsData(parsed, user?.uid || null);
    } catch (err) {
      setParseError(err?.message || "Could not read Capital Gains Excel file.");
    }
  };

  /* ---------------- Derived data ---------------- */
  const enriched = useMemo(
    () => (casData?.holdings ? enrichHoldingsWithCatalog(casData.holdings, funds) : []),
    [casData, funds]
  );

  const fundRows = useMemo(() => {
    const map = new Map();
    for (const h of keepHoldingsWithInvestment(enriched)) {
      if (!h.isActive) continue;
      const name = h.matchedName || h.schemeName;
      const r = map.get(name) || {
        name,
        category: h.category,
        amc: shortAmcName(h.fundHouse || h.amcName),
        units: 0,
        nav: h.nav || 0,
        invested: 0,
        value: 0,
        xirr3Y: h.xirr3Y,
        ...holdingCagr(h.matchedFund),
        matchedFund: h.matchedFund,
        matchedName: h.matchedName,
      };
      r.units += h.units || 0;
      r.invested += h.invested || 0;
      r.value += h.valuation || 0;
      if (h.nav) r.nav = h.nav;
      map.set(name, r);
    }
    const totalValue = Array.from(map.values()).reduce((s, r) => s + r.value, 0);
    return Array.from(map.values()).map((r) => {
      const gain = r.value - r.invested;
      const returnPct = r.invested > 0 ? (gain / r.invested) * 100 : 0;
      const avgNav = r.units > 0 ? r.invested / r.units : null;
      return {
        ...r,
        gain,
        returnPct,
        avgNav,
        per100: r.invested > 0 ? (r.value / r.invested) * 100 : 100,
        share: totalValue > 0 ? (r.value / totalValue) * 100 : 0,
        verdict: verdictFor(returnPct),
      };
    });
  }, [enriched]);

  const sortedRows = useMemo(() => {
    const rows = [...fundRows];
    if (sortBy === "best") rows.sort((a, b) => b.returnPct - a.returnPct);
    else if (sortBy === "worst") rows.sort((a, b) => a.returnPct - b.returnPct);
    else rows.sort((a, b) => b.value - a.value);
    return rows;
  }, [fundRows, sortBy]);

  const story = useMemo(() => {
    if (!fundRows.length) return null;
    const invested = fundRows.reduce((s, r) => s + r.invested, 0);
    const value = fundRows.reduce((s, r) => s + r.value, 0);
    const gain = value - invested;
    const byGain = [...fundRows].sort((a, b) => b.gain - a.gain);
    const winners = fundRows.filter((r) => r.gain >= 0);
    const losers = fundRows.filter((r) => r.gain < 0);

    // Top 5 & Bottom 5 ranked by selected metric (Return %, Profit, 3Y XIRR, or 3Y CAGR)
    const rankable = fundRows.filter(
      (r) => typeof r[rankMetric] === "number" && Number.isFinite(r[rankMetric])
    );
    const bySelected = [...rankable].sort((a, b) => b[rankMetric] - a[rankMetric]);

    return {
      invested,
      value,
      gain,
      returnPct: invested > 0 ? (gain / invested) * 100 : 0,
      per100: invested > 0 ? (value / invested) * 100 : 100,
      best: bySelected.slice(0, 5),
      worst: [...bySelected].reverse().slice(0, 5),
      topEarner: byGain[0],
      winners: winners.length,
      losers: losers.length,
      lossAmount: losers.reduce((s, r) => s + r.gain, 0),
      maxAbsReturn: Math.max(...fundRows.map((r) => Math.abs(r.returnPct)), 1),
    };
  }, [fundRows, rankMetric]);

  const hasCostBasis = Boolean(story && story.invested > 0);

  const scoredHoldings = useMemo(() => {
    const navSeries = rankHistory?.navSeries || {};
    return fundRows.map((row) => {
      const navPoints = findNavSeries(navSeries, row.matchedName || row.name);
      const score = scoreFund(row.matchedFund, navPoints);
      const alert = fundAlertTone({
        fund: row.matchedFund,
        navPoints,
        lossValue: row.gain,
      });
      return { ...row, score, alert, weakRatio: isWeakRiskReward(row.matchedFund, navPoints) };
    });
  }, [fundRows, rankHistory]);

  const holdingAlert = useMemo(() => {
    const map = new Map();
    for (const row of scoredHoldings) {
      map.set(row.name, row.alert);
      if (row.matchedName) map.set(row.matchedName, row.alert);
    }
    return map;
  }, [scoredHoldings]);

  const lossPlans = useMemo(() => {
    if (!hasCostBasis) return [];
    return scoredHoldings
      .filter((row) => row.gain < 0)
      .map((row) => ({
        ...row,
        ...exitPlanForHolding(
          row,
          row.score,
          pickSwitchTargets(row, scoredHoldings, funds, rankHistory?.navSeries)
        ),
      }))
      .sort(rankExitPriority);
  }, [funds, hasCostBasis, rankHistory, scoredHoldings]);

  const sipCandidates = useMemo(() => {
    const exitNames = new Set(
      lossPlans.filter((row) => row.action === "Exit candidate").map((row) => row.name)
    );
    return scoredHoldings
      .filter(
        (row) =>
          row.score &&
          row.score.xirr3Y != null &&
          row.score.xirr3Y > 0 &&
          !isCashLikeCategory(row.category) &&
          !exitNames.has(row.name)
      )
      .sort((a, b) => b.score.ratio - a.score.ratio)
      .slice(0, 5);
  }, [lossPlans, scoredHoldings]);

  const exitCash = useMemo(() => {
    const rows = lossPlans.filter((row) => row.action === "Exit candidate");
    return {
      count: rows.length,
      value: rows.reduce((sum, row) => sum + (row.value || 0), 0),
      loss: rows.reduce((sum, row) => sum + (row.gain || 0), 0),
    };
  }, [lossPlans]);

  const recentTxs = useMemo(() => recentStatementTransactions(casData), [casData]);

  const cashflow = useMemo(() => {
    const txs = recentTxs;
    let sipInflow = 0;
    let lumpInflow = 0;
    let outflow = 0;
    let sipCount = 0;
    let purchaseCount = 0;
    let redeemCount = 0;
    for (const t of txs) {
      if (t.amount < 0) {
        outflow += Math.abs(t.amount);
        redeemCount++;
      } else if (t.type === "SIP") {
        sipInflow += t.amount;
        sipCount++;
      } else {
        lumpInflow += t.amount;
        purchaseCount++;
      }
    }
    const totalInvested1M = sipInflow + lumpInflow;
    return {
      sipInflow,
      lumpInflow,
      totalInvested1M,
      outflow,
      net1M: totalInvested1M - outflow,
      sipCount,
      purchaseCount,
      redeemCount,
      count: txs.length,
    };
  }, [recentTxs]);

  // Existing Monthly SIPs grouped by Fund
  const monthlySips = useMemo(() => {
    const txs = recentTxs.filter(
      (t) => t.type === "SIP" && (t.amount || 0) > 0
    );
    const byIsin = new Map();
    for (const h of enriched) {
      if (h.isin && !byIsin.has(h.isin)) byIsin.set(h.isin, h);
    }

    const map = new Map();
    for (const tx of txs) {
      const match = tx.isin ? byIsin.get(tx.isin) : null;
      const name =
        match?.matchedName ||
        tx.scheme.replace(/^[A-Z0-9]+\s*-\s*/, "").trim();
      const day = tx.date ? Number(tx.date.split("-")[0]) : null;
      const entry = map.get(name) || {
        name,
        amc: shortAmcName(match?.fundHouse || match?.amcName || tx.amc),
        category: match?.category || "",
        matchedFund: match?.matchedFund || null,
        amount: 0,
        count: 0,
        days: [],
      };
      entry.amount += tx.amount;
      entry.count += 1;
      if (day && !entry.days.includes(day)) entry.days.push(day);
      map.set(name, entry);
    }

    const rows = Array.from(map.values())
      .map((r) => ({ ...r, days: r.days.sort((a, b) => a - b) }))
      .sort((a, b) => b.amount - a.amount);
    const total = rows.reduce((s, r) => s + r.amount, 0);
    return {
      rows: rows.map((r) => ({ ...r, share: total > 0 ? (r.amount / total) * 100 : 0 })),
      total,
    };
  }, [recentTxs, enriched]);

  // Next Big Milestone Planner
  const milestonePlan = useMemo(() => {
    if (!story) return null;
    const current = story.value;
    const upcoming = MILESTONES.filter((m) => m > current);
    const options = upcoming.length >= 2 ? upcoming.slice(0, 2) : [Math.ceil(current / 1e7) * 1e7 + 1e7];
    const target = options[Math.min(selectedGoalOffset, options.length - 1)];
    const gap = Math.max(0, target - current);
    const progressPct = Math.min(100, (current / target) * 100);

    // Default monthly pace: past 1-month SIPs (or total 1M invested if no SIPs, or 50K fallback)
    const defaultMonthly =
      cashflow.sipInflow > 0
        ? Math.round(cashflow.sipInflow / 1000) * 1000
        : cashflow.totalInvested1M > 0
        ? Math.round(cashflow.totalInvested1M / 1000) * 1000
        : 50000;
    const monthlyPace = customPace !== null ? customPace : defaultMonthly;
    const etaMonths = monthsToTarget(current, target, monthlyPace, expectedReturn);
    const defaultMonths =
      etaMonths === null ? 24 : etaMonths === 0 ? 1 : Math.min(120, Math.max(1, etaMonths));
    const horizonMonths = customMonths !== null ? customMonths : defaultMonths;
    const projectedValue = projectValue(current, monthlyPace, horizonMonths, expectedReturn);
    const lumpsumValue = growAmount(lumpsum, horizonMonths, expectedReturn);
    const combinedValue = projectedValue + lumpsumValue;
    const needed6M = monthlyNeeded(current + lumpsum, target, 6, expectedReturn);
    const needed12M = monthlyNeeded(current + lumpsum, target, 12, expectedReturn);

    return {
      options,
      target,
      gap,
      progressPct,
      defaultMonthly,
      monthlyPace,
      lumpsum,
      etaMonths,
      horizonMonths,
      projectedValue,
      lumpsumValue,
      combinedValue,
      needed6M,
      needed12M,
    };
  }, [story, cashflow, selectedGoalOffset, customMonths, customPace, lumpsum, expectedReturn]);

  const trend = useMemo(() => {
    const arr = casData?.monthlyValuation || [];
    if (arr.length < 2) return null;
    const first = arr[0];
    const last = arr[arr.length - 1];
    const totalInvested = story?.invested || 0;
    const stepPace =
      cashflow.sipInflow > 0
        ? cashflow.sipInflow
        : cashflow.totalInvested1M > 0
        ? cashflow.totalInvested1M
        : 0;

    // 1. Total cumulative invested per month across the 12 months
    const n = arr.length;
    const investedSeries = new Array(n).fill(0);
    investedSeries[n - 1] = totalInvested;
    if (n >= 2) {
      investedSeries[n - 2] = Math.max(0, totalInvested - cashflow.net1M);
    }
    for (let i = n - 3; i >= 0; i--) {
      investedSeries[i] = Math.max(0, investedSeries[i + 1] - stepPace);
    }

    // 2. Pure monthly investment by AMC (money invested IN each month, NOT cumulative)
    // Latest month (n-1) = exact SIPs + purchases per AMC from transactions.
    // Prior months = active SIPs reconstructed from each SIP's instalment number in the statement.
    const amcMonthlyMap = new Map();
    const ensureAmc = (amc) => {
      if (!amcMonthlyMap.has(amc)) amcMonthlyMap.set(amc, new Array(n).fill(0));
      return amcMonthlyMap.get(amc);
    };

    // Map ISIN -> clean AMC name from holdings/folioDetails (guards against page-header noise)
    const amcByIsin = new Map();
    for (const h of enriched) {
      if (h.isin && (h.fundHouse || h.amcName)) {
        amcByIsin.set(h.isin, shortAmcName(h.fundHouse || h.amcName));
      }
    }
    for (const f of casData?.folioDetails || []) {
      if (f.isin && f.amcName && !amcByIsin.has(f.isin)) {
        amcByIsin.set(f.isin, shortAmcName(f.amcName));
      }
    }

    // Group SIP transactions by scheme+amc to handle fortnightly/multiple SIPs cleanly
    const positiveTxs = recentTxs.filter((tx) => (tx.amount || 0) > 0);
    const sipByScheme = new Map();
    for (const tx of positiveTxs) {
      const amc =
        (tx.isin && amcByIsin.get(tx.isin)) || shortAmcName(tx.amc);
      const arrVals = ensureAmc(amc);
      // Exact amount invested in the latest statement month
      arrVals[n - 1] += tx.amount;

      if (tx.type === "SIP") {
        const key = `${amc}|${tx.scheme}`;
        const list = sipByScheme.get(key) || [];
        list.push({
          amc,
          amount: tx.amount,
          instalment: parseSipMonthsActive(tx.description),
        });
        sipByScheme.set(key, list);
      }
    }

    // Backfill prior months (0 .. n-2) with active SIPs based on instalment number
    for (const list of sipByScheme.values()) {
      const amc = list[0].amc;
      const arrVals = ensureAmc(amc);
      for (const item of list) {
        // How many prior months was this SIP active?
        const monthsActive = Math.min(n, item.instalment);
        for (let offset = 1; offset < monthsActive; offset++) {
          const mIdx = n - 1 - offset;
          if (mIdx >= 0) arrVals[mIdx] += item.amount;
        }
      }
    }

    // Sort AMCs by total 12-month investment descending; group beyond top 6 into "Other AMCs"
    const amcEntries = Array.from(amcMonthlyMap.entries())
      .map(([amc, values]) => ({
        amc,
        values: values.map((v) => Number(v.toFixed(2))),
        total: values.reduce((a, b) => a + b, 0),
      }))
      .filter((e) => e.total > 0)
      .sort((a, b) => b.total - a.total);

    let amcSeries = amcEntries.slice(0, 6);
    if (amcEntries.length > 6) {
      const otherVals = new Array(n).fill(0);
      for (const e of amcEntries.slice(6)) {
        for (let i = 0; i < n; i++) otherVals[i] += e.values[i];
      }
      amcSeries.push({
        amc: "Other AMCs",
        values: otherVals.map((v) => Number(v.toFixed(2))),
        total: otherVals.reduce((a, b) => a + b, 0),
      });
    }

    const monthlyTotals = new Array(n).fill(0);
    for (const s of amcSeries) {
      for (let i = 0; i < n; i++) monthlyTotals[i] += s.values[i];
    }

    // Build per-month descending stack slots so EVERY month's stacked bar
    // renders its AMC segments strictly sorted largest (bottom) -> smallest (top)
    const maxSlots = amcSeries.length;
    const amcStackSlots = Array.from({ length: maxSlots }, () => ({
      values: new Array(n).fill(0),
      labels: new Array(n).fill(""),
    }));
    for (let m = 0; m < n; m++) {
      const monthItems = amcSeries
        .map((s) => ({ amc: s.amc, val: s.values[m] }))
        .filter((item) => item.val > 0)
        .sort((a, b) => b.val - a.val);
      for (let slot = 0; slot < monthItems.length; slot++) {
        amcStackSlots[slot].values[m] = monthItems[slot].val;
        amcStackSlots[slot].labels[m] = monthItems[slot].amc;
      }
    }

    return {
      arr,
      investedSeries,
      amcSeries,
      amcStackSlots,
      monthlyTotals,
      total12MInvested: monthlyTotals.reduce((a, b) => a + b, 0),
      first,
      last,
      change: last.valuation - first.valuation,
      changePct: ((last.valuation - first.valuation) / first.valuation) * 100,
    };
  }, [casData, enriched, story, cashflow, recentTxs]);

  const whereMoney = useMemo(() => {
    const map = new Map();
    for (const r of fundRows) {
      const key = allocBy === "amc" ? r.amc : r.category;
      map.set(key, (map.get(key) || 0) + r.value);
    }
    const total = Array.from(map.values()).reduce((a, b) => a + b, 0);
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value, share: total ? (value / total) * 100 : 0 }))
      .sort((a, b) => b.value - a.value);
  }, [fundRows, allocBy]);

  const statementFundNames = useMemo(
    () =>
      Array.from(
        new Set(fundRows.map((r) => r.matchedName).filter(Boolean))
      ).sort(),
    [fundRows]
  );

  const missing = useMemo(
    () => statementFundNames.filter((name) => !investedSet.has(name)),
    [statementFundNames, investedSet]
  );

  const extras = useMemo(
    () => watchlist.filter((name) => !statementFundNames.includes(name)).sort(),
    [watchlist, statementFundNames]
  );

  const unmatchedHoldings = useMemo(
    () => fundRows.filter((r) => !r.matchedName).map((r) => r.name),
    [fundRows]
  );

  /* ---------------- Render ---------------- */
  return (
    <div className="ci-page">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          handleFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={cgsInputRef}
        type="file"
        accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
        hidden
        onChange={(e) => {
          handleCgsFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {pendingBuffer && (
        <section className="ci-card">
          <div className="ci-row" style={{ marginBottom: 10 }}>
            <Lock size={14} /> <strong>Unlock statement</strong>
            <span className="ci-muted ci-small">{pendingFileName}</span>
          </div>
          {passwordError && <p className="ci-neg ci-small" style={{ margin: "0 0 10px" }}>{passwordError}</p>}
          <form
            className="ci-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (pdfPassword.trim()) processPdfBuffer(pendingBuffer, pendingFileName, pdfPassword.trim());
            }}
          >
            <input
              type="password"
              className="ci-input"
              placeholder="PDF password (PAN for CDSL / DigiLocker, or the CAMS / MF Central password)"
              value={pdfPassword}
              onChange={(e) => setPdfPassword(e.target.value)}
              autoFocus
            />
            <button className="ci-btn ci-btn-primary" disabled={parsing || !pdfPassword.trim()}>
              {parsing ? "Unlocking…" : "Unlock"}
            </button>
            <button type="button" className="ci-btn" onClick={() => setPendingBuffer(null)}>
              Cancel
            </button>
          </form>
        </section>
      )}

      {parseError && <div className="ci-alert">{parseError}</div>}
      {cloudError && <div className="ci-alert">{cloudError}</div>}

      {!casData ? (
        <StatementImportPanel
          parsing={parsing}
          dragging={dragging}
          onChooseFile={() => fileInputRef.current?.click()}
          onDragState={setDragging}
          onDropFile={handleFile}
        />
      ) : (
        story && (
          <>
            {/* Minimal Header */}
            <div className="ci-topbar">
              <div>
                <div className="ci-eyebrow">
                  {casData.meta?.periodFrom && casData.meta?.periodTo && casData.meta.periodFrom !== casData.meta.periodTo
                    ? `${casData.meta.periodFrom} – ${casData.meta.periodTo}`
                    : `As on ${casData.meta?.asOnDate || casData.meta?.periodTo || ""}`}
                  {casData.meta?.source === "mfcentral" ? " · MF Central / CAMS" : casData.meta?.source === "cdsl" ? " · CDSL" : ""}
                  {casData.meta?.statementType === "summary" ? " · Summary" : ""}
                  {user ? (
                    <span> · {cloudSyncing ? "Syncing…" : "Synced to Google account"}</span>
                  ) : (
                    <span> · Saved only in this browser</span>
                  )}
                </div>
                <h1 className="ci-title">Investment Summary</h1>
              </div>
              <div className="ci-row">
                <button className="ci-btn" onClick={() => fileInputRef.current?.click()} disabled={parsing}>
                  <Upload size={13} /> {parsing ? "Reading…" : "Upload statement PDF"}
                </button>
                <button className="ci-btn" onClick={() => cgsInputRef.current?.click()}>
                  <Upload size={13} /> {cgsData ? "Update Capital Gains" : "Upload Capital Gains"}
                </button>
                <button className="ci-btn" onClick={() => exportCsv(sortedRows, casData.meta?.asOnDate)}>
                  <Download size={13} /> Export
                </button>
                <button className="ci-icon-btn" title="Clear statement" onClick={clearCasData}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>

            <StatementImportPanel
              compact
              parsing={parsing}
              dragging={dragging}
              onChooseFile={() => fileInputRef.current?.click()}
              onDragState={setDragging}
              onDropFile={handleFile}
            />

            {casData.meta?.statementType === "summary" && (
              <section className="ci-card">
                <strong style={{ fontSize: 13.5 }}>Summary CAS loaded</strong>
                <div className="ci-muted ci-small">
                  Holdings, invested amount, and profit/loss come from this Summary CAS. Upload a Detailed CAS to read SIPs and past-month transactions.
                </div>
              </section>
            )}

            {casData.meta?.statementType === "detailed" && story && story.value > 0 && story.invested === 0 && (
              <section className="ci-card">
                <strong style={{ fontSize: 13.5 }}>Detailed CAS loaded</strong>
                <div className="ci-muted ci-small">
                  This Detailed CAS has holdings and transactions, but not the invested cost. Upload a Summary CAS to read invested amount and profit/loss.
                </div>
              </section>
            )}

            {!user && (
              <section className="ci-card ci-sync">
                <div className="ci-row" style={{ justifyContent: "space-between", width: "100%" }}>
                  <div>
                    <strong style={{ fontSize: 13.5 }}>Keep this statement on your Google account</strong>
                    <div className="ci-muted ci-small">
                      Use Sign in & Save to keep this uploaded statement on your Google account.
                    </div>
                  </div>
                  <button
                    className="ci-btn ci-btn-primary"
                    disabled={saving}
                    onClick={() => signInAndSaveGuestSession()}
                  >
                    Sign in & Save
                  </button>
                </div>
              </section>
            )}

            {/* Minimal Monochrome Summary Strip */}
            <section className="ci-summary-strip">
              <div className="ci-sum-cell">
                <span className="ci-label">Current Value</span>
                <span className="ci-big">{inr(story.value)}</span>
                <span className="ci-muted ci-small">
                  {hasCostBasis ? `Put in ${inr(story.invested)}` : "Invested amount is on Summary CAS"}
                </span>
              </div>

              <div className="ci-sum-cell">
                <span className="ci-label">Total Profit / Loss</span>
                {hasCostBasis ? (
                  <>
                    <span className={`ci-big ${story.gain >= 0 ? "ci-pos" : "ci-neg"}`}>
                      {story.gain >= 0 ? "+" : ""}
                      {inr(story.gain)}
                    </span>
                    <span className="ci-muted ci-small">
                      {pct(story.returnPct)} · ₹100 is now ₹{story.per100.toFixed(0)}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="ci-big">—</span>
                    <span className="ci-muted ci-small">Upload Summary CAS for profit/loss</span>
                  </>
                )}
              </div>

              <div className="ci-sum-cell">
                <span className="ci-label">Invested (Past 1 Month)</span>
                <span className="ci-big">{inr(cashflow.totalInvested1M)}</span>
                <span className="ci-muted ci-small">
                  {inr(cashflow.sipInflow)} SIP ({cashflow.sipCount})
                  {cashflow.lumpInflow > 0 ? ` + ${inr(cashflow.lumpInflow)} one-time` : ""}
                  {cashflow.outflow > 0 ? ` · ${inr(cashflow.outflow)} redeemed` : ""}
                </span>
              </div>

              <div className="ci-sum-cell">
                <span className="ci-label">Funds in Profit</span>
                {hasCostBasis ? (
                  <>
                    <span className="ci-big">
                      {story.winners}
                      <span className="ci-muted" style={{ fontWeight: 500, fontSize: 18 }}>
                        {" "}
                        / {fundRows.length}
                      </span>
                    </span>
                    <span className="ci-muted ci-small">
                      {story.losers > 0
                        ? `${story.losers} in loss (${inr(story.lossAmount)})`
                        : "All funds positive"}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="ci-big">{fundRows.length}</span>
                    <span className="ci-muted ci-small">Active holdings in this statement</span>
                  </>
                )}
              </div>
            </section>

            {/* Next Big Milestone Planner */}
            {milestonePlan && (
              <section className="ci-card">
                <div className="ci-card-head-split">
                  <div>
                    <div className="ci-eyebrow">Next Big Milestone</div>
                    <h3 style={{ marginTop: 2 }}>
                      {inr(story.value)} → {milestoneLabel(milestonePlan.target)}{" "}
                      <span className="ci-muted" style={{ fontWeight: 500, fontSize: 14 }}>
                        ({inr(milestonePlan.gap)} to go · {milestonePlan.progressPct.toFixed(1)}%)
                      </span>
                    </h3>
                  </div>

                  {milestonePlan.options.length > 1 && (
                    <div className="ci-seg">
                      {milestonePlan.options.map((m, idx) => (
                        <button
                          key={m}
                          className={selectedGoalOffset === idx ? "is-on" : ""}
                          onClick={() => {
                            setSelectedGoalOffset(idx);
                            setCustomMonths(null);
                            setCustomPace(null);
                            setLumpsum(0);
                          }}
                        >
                          Target {milestoneLabel(m)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Progress bar */}
                <div className="ci-milestone-bar">
                  <div
                    className="ci-milestone-fill"
                    style={{ width: `${milestonePlan.progressPct}%` }}
                  />
                </div>

                {/* Interactive Pace & Required Investment Grid */}
                <div className="ci-milestone-grid">
                  <div className="ci-milestone-box">
                    <span className="ci-label">At your monthly investment pace</span>
                    <MonthlyAmountInput
                      value={milestonePlan.monthlyPace}
                      onChange={setCustomPace}
                      label="Monthly investment pace"
                    />
                    <div className="ci-pace-controls">
                      <label className="ci-muted ci-small ci-month-line">
                        After
                        <DurationInput
                          months={milestonePlan.horizonMonths}
                          onChange={setCustomMonths}
                        />
                        : {inr(milestonePlan.projectedValue)}
                        {milestonePlan.projectedValue >= milestonePlan.target
                          ? " · reaches target"
                          : ` · ${inr(milestonePlan.target - milestonePlan.projectedValue)} short`}
                      </label>
                      <input
                        type="range"
                        min={1}
                        max={120}
                        step={1}
                        value={milestonePlan.horizonMonths}
                        onChange={(e) => setCustomMonths(Number(e.target.value))}
                        className="ci-slider"
                        aria-label="Horizon at current monthly investment pace"
                      />
                    </div>
                  </div>

                  <div className="ci-milestone-box">
                    <span className="ci-label">Lumpsum</span>
                    <MonthlyAmountInput
                      value={milestonePlan.lumpsum}
                      onChange={setLumpsum}
                      label="Lumpsum amount"
                      suffix=""
                      max={100000000}
                    />
                    <span className="ci-muted ci-small ci-lumpsum-math">
                      After {formatDuration(milestonePlan.horizonMonths)}: {inr(milestonePlan.projectedValue)} + {inr(milestonePlan.lumpsumValue)} = {inr(milestonePlan.combinedValue)}
                      {milestonePlan.combinedValue >= milestonePlan.target
                        ? " · reaches target"
                        : ` · ${inr(milestonePlan.target - milestonePlan.combinedValue)} short`}
                    </span>
                  </div>

                  <div className="ci-milestone-box">
                    <span className="ci-label">To reach in 6 / 12 months</span>
                    <div className="ci-horizon-kpis">
                      <div className="ci-horizon-row">
                        <span className="ci-muted ci-small">6 months</span>
                        <strong>
                          {milestonePlan.needed6M > 0 ? `${inr(milestonePlan.needed6M)} / mo` : "No extra needed"}
                        </strong>
                      </div>
                      <div className="ci-horizon-row">
                        <span className="ci-muted ci-small">12 months</span>
                        <strong>
                          {milestonePlan.needed12M > 0 ? `${inr(milestonePlan.needed12M)} / mo` : "No extra needed"}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div className="ci-milestone-box">
                    <span className="ci-label">Assumed annual return</span>
                    <div className="ci-seg" style={{ marginTop: 6 }}>
                      {[8, 12, 15].map((r) => (
                        <button
                          key={r}
                          className={expectedReturn === r ? "is-on" : ""}
                          onClick={() => setExpectedReturn(r)}
                        >
                          {r}%
                        </button>
                      ))}
                    </div>
                    <span className="ci-muted ci-small" style={{ marginTop: 4 }}>
                      Past 1M SIP pace: {inr(cashflow.sipInflow)}/mo
                    </span>
                  </div>
                </div>
              </section>
            )}

            {/* Realised Capital Gains & Tax-Free LTCG Headroom */}
            {cgsData ? (
              (() => {
                const s = cgsData.summary;
                const usedTaxable = s.taxableLtcgAfterSetoff;
                const remaining = Math.max(0, ltcgLimit - usedTaxable);
                const overLimit = Math.max(0, usedTaxable - ltcgLimit);
                const usedPct = Math.min(100, (usedTaxable / ltcgLimit) * 100);
                return (
                  <section className="ci-card">
                    <div className="ci-card-head-split">
                      <div>
                        <div className="ci-eyebrow">Realised Capital Gains · This FY</div>
                        <h3 style={{ marginTop: 2 }}>
                          {overLimit > 0
                            ? `${inr(overLimit)} above ${inr(ltcgLimit)} tax-free limit`
                            : `${inr(remaining)} tax-free LTCG headroom left`}{" "}
                          <span className="ci-muted" style={{ fontWeight: 500, fontSize: 13.5 }}>
                            ({usedPct.toFixed(1)}% of {inr(ltcgLimit)} used)
                          </span>
                        </h3>
                      </div>

                      <div className="ci-row">
                        <div className="ci-seg">
                          <button
                            className={ltcgLimit === 125000 ? "is-on" : ""}
                            onClick={() => setLtcgLimit(125000)}
                          >
                            ₹1.25 L limit
                          </button>
                          <button
                            className={ltcgLimit === 150000 ? "is-on" : ""}
                            onClick={() => setLtcgLimit(150000)}
                          >
                            ₹1.50 L target
                          </button>
                        </div>
                        <button
                          className="ci-icon-btn"
                          title="Remove Capital Gains report"
                          onClick={clearCgsData}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="ci-milestone-bar">
                      <div
                        className="ci-milestone-fill"
                        style={{
                          width: `${usedPct}%`,
                          background: overLimit > 0 ? "var(--neg)" : "var(--text)",
                        }}
                      />
                    </div>

                    <div className="ci-milestone-grid">
                      <div className="ci-milestone-box">
                        <span className="ci-label">Remaining Tax-Free</span>
                        <div className={`ci-big-sm ${overLimit > 0 ? "ci-neg" : "ci-pos"}`}>
                          {overLimit > 0 ? "₹0" : inr(remaining)}
                        </div>
                        <span className="ci-muted ci-small">
                          After {s.stcg < 0 ? "STCL set-off" : "LTCG realised"}
                        </span>
                      </div>

                      <div className="ci-milestone-box">
                        <span className="ci-label">Long-Term Gain (LTCG)</span>
                        <div className={`ci-big-sm ${s.ltcg >= 0 ? "ci-pos" : "ci-neg"}`}>
                          {s.ltcg >= 0 ? "+" : ""}
                          {inr(s.ltcg)}
                        </div>
                        <span className="ci-muted ci-small">
                          Sold {inr(s.ltcgProceeds)} (cost {inr(s.ltcgCost)})
                        </span>
                      </div>

                      <div className="ci-milestone-box">
                        <span className="ci-label">Short-Term Gain / Loss</span>
                        <div className={`ci-big-sm ${s.stcg >= 0 ? "ci-pos" : "ci-neg"}`}>
                          {s.stcg >= 0 ? "+" : ""}
                          {inr(s.stcg)}
                        </div>
                        <span className="ci-muted ci-small">
                          {s.stcg < 0 ? "Offsets LTCG tax" : "Taxed at STCG rate"}
                        </span>
                      </div>

                      <div className="ci-milestone-box">
                        <span className="ci-label">Net Realised Profit</span>
                        <div className={`ci-big-sm ${s.netRealisedGain >= 0 ? "ci-pos" : "ci-neg"}`}>
                          {s.netRealisedGain >= 0 ? "+" : ""}
                          {inr(s.netRealisedGain)}
                        </div>
                        <span className="ci-muted ci-small">
                          Across {cgsData.schemes.length} scheme{cgsData.schemes.length === 1 ? "" : "s"}
                        </span>
                      </div>
                    </div>

                    {cgsData.schemes.length > 0 && (
                      <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border-subtle)" }}>
                        <button
                          className="ci-collapse"
                          onClick={() => setShowCgsSchemes((v) => !v)}
                        >
                          <span className="ci-small">
                            <strong>Scheme-level realised gains</strong>{" "}
                            <span className="ci-muted">· {cgsData.schemes.length} schemes</span>
                          </span>
                          <ChevronDown
                            size={15}
                            style={{
                              transform: showCgsSchemes ? "rotate(180deg)" : "none",
                              transition: "0.2s",
                            }}
                          />
                        </button>
                        {showCgsSchemes && (
                          <div className="ci-tx">
                            {cgsData.schemes.map((sc, i) => (
                              <div key={i} className="ci-tx-row">
                                <div className="ci-tx-body">
                                  <div className="ci-strong ci-ellipsis">{sc.schemeName}</div>
                                  <div className="ci-muted ci-small">
                                    Sold {inr(sc.proceeds, false)} · Cost {inr(sc.cost, false)}
                                    {sc.stcg !== 0
                                      ? ` · STCG ${sc.stcg >= 0 ? "+" : ""}${inr(sc.stcg, false)}`
                                      : ""}
                                  </div>
                                </div>
                                <span
                                  className={`ci-strong ${sc.ltcg >= 0 ? "ci-pos" : "ci-neg"}`}
                                  style={{ whiteSpace: "nowrap" }}
                                >
                                  LTCG {sc.ltcg >= 0 ? "+" : ""}
                                  {inr(sc.ltcg, false)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                );
              })()
            ) : (
              <CapitalGainsImportPanel onChooseFile={() => cgsInputRef.current?.click()} />
            )}
            {cgsData && (
              <CapitalGainsImportPanel
                compact
                onChooseFile={() => cgsInputRef.current?.click()}
              />
            )}

            {/* Best & Worst Performers (Top 5 / Bottom 5 with Return %, Profit, 3Y XIRR, and 3Y CAGR) */}
            {hasCostBasis && (
            <section className="ci-split">
              <div className="ci-card">
                <div className="ci-card-head" style={{ alignItems: "center", flexWrap: "wrap" }}>
                  <h3>Best performing funds (Top 5)</h3>
                  <div className="ci-seg">
                    {[
                      ["returnPct", "Return %"],
                      ["gain", "Profit (₹)"],
                      ["xirr3Y", "3Y XIRR"],
                      ["cagr3Y", "3Y CAGR"],
                    ].map(([k, l]) => (
                      <button
                        key={k}
                        className={rankMetric === k ? "is-on" : ""}
                        onClick={() => setRankMetric(k)}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                </div>
                {story.best.map((r, i) => {
                  const val = r[rankMetric];
                  return (
                    <div
                      key={r.name}
                      className="ci-rank-row"
                      onClick={() => r.matchedFund && setSelectedFund(r.matchedFund)}
                    >
                      <span className="ci-rank-idx">0{i + 1}</span>
                      <div className="ci-rank-body">
                        <div className={`ci-rank-name ${holdingAlert.get(r.name) ? "neg" : ""}`}>{r.name}</div>
                        <div className="ci-rank-sub">
                          {rankMetric === "returnPct"
                            ? `${cagrLabel(r)} · ₹100 → ₹${r.per100.toFixed(0)} · earned ${inr(r.gain)}`
                            : `${cagrLabel(r)} · ${pct(r.returnPct)} return · value ${inr(r.value)}`}
                        </div>
                      </div>
                      <span className={`${val >= 0 ? "ci-pos" : "ci-neg"} ci-strong`}>
                        {rankMetric === "gain" ? `${val >= 0 ? "+" : ""}${inr(val)}` : pct(val)}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="ci-card">
                <div className="ci-card-head" style={{ alignItems: "center", flexWrap: "wrap" }}>
                  <h3>Weakest performing funds (Bottom 5)</h3>
                  <div className="ci-seg">
                    {[
                      ["returnPct", "Return %"],
                      ["gain", "Profit (₹)"],
                      ["xirr3Y", "3Y XIRR"],
                      ["cagr3Y", "3Y CAGR"],
                    ].map(([k, l]) => (
                      <button
                        key={k}
                        className={rankMetric === k ? "is-on" : ""}
                        onClick={() => setRankMetric(k)}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                </div>
                {story.worst.map((r, i) => {
                  const val = r[rankMetric];
                  return (
                    <div
                      key={r.name}
                      className="ci-rank-row"
                      onClick={() => r.matchedFund && setSelectedFund(r.matchedFund)}
                    >
                      <span className="ci-rank-idx">0{i + 1}</span>
                      <div className="ci-rank-body">
                        <div className={`ci-rank-name ${holdingAlert.get(r.name) ? "neg" : ""}`}>{r.name}</div>
                        <div className="ci-rank-sub">
                          {rankMetric === "returnPct"
                            ? `${cagrLabel(r)} · ₹100 → ₹${r.per100.toFixed(0)} · ${
                                r.gain < 0 ? `down ${inr(Math.abs(r.gain))}` : `earned ${inr(r.gain)}`
                              }`
                            : `${cagrLabel(r)} · ${pct(r.returnPct)} return · value ${inr(r.value)}`}
                        </div>
                      </div>
                      <span className={`${val < 0 ? "ci-neg" : "ci-muted"} ci-strong`}>
                        {rankMetric === "gain" ? `${val >= 0 ? "+" : ""}${inr(val)}` : pct(val)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
            )}

            {hasCostBasis && (
            <section className="ci-split ci-split-match">
              <div className="ci-card">
                <div className="ci-card-head">
                  <div>
                    <h3>Best SIP candidates</h3>
                    <span className="ci-muted ci-small">
                      Among funds you already hold, ranked by 3Y SIP XIRR versus risk
                    </span>
                  </div>
                </div>
                {sipCandidates.length === 0 ? (
                  <div className="ci-muted ci-small">
                    Not enough catalog history to rank the current holdings.
                  </div>
                ) : (
                  sipCandidates.map((row, i) => (
                    <div
                      key={row.name}
                      className="ci-rank-row"
                      onClick={() => row.matchedFund && setSelectedFund(row.matchedFund)}
                    >
                      <span className="ci-rank-idx">0{i + 1}</span>
                      <div className="ci-rank-body">
                        <div className={`ci-rank-name ${row.alert ? "neg" : ""}`}>{row.name}</div>
                        <div className="ci-rank-sub ci-scroll-x">
                          3Y SIP XIRR {pct(row.score.xirr3Y)} · risk {row.score.risk.toFixed(1)}
                          {row.score.maxDrawdown != null ? ` · max drop ${row.score.maxDrawdown.toFixed(1)}%` : ""}
                          {row.gain < 0 ? " · currently in loss" : ""}
                          {row.category === "ELSS" ? " · new units lock for 3 years" : ""}
                        </div>
                      </div>
                      <span className={`ci-strong ${row.alert || row.weakRatio ? "ci-neg" : ""}`}>
                        {row.score.ratio.toFixed(2)}
                      </span>
                    </div>
                  ))
                )}
                <div className="ci-muted ci-small" style={{ marginTop: 10 }}>
                  Score = 3Y SIP XIRR ÷ estimated risk. Higher is better risk-to-reward.
                  Trailing SIP XIRR for now; rolling SIP stats need longer NAV history.
                  Historical ranking only, not a buy instruction. Talk to a financial expert before acting.
                </div>
              </div>

              <div className="ci-card ci-card-match">
                <div className="ci-card-fill">
                  <div className="ci-card-head">
                    <div>
                      <h3>Loss-making holdings</h3>
                      <span className="ci-muted ci-small">
                        {lossPlans.length === 0
                          ? "No current holding is below its invested amount"
                          : `${lossPlans.length} fund${lossPlans.length === 1 ? "" : "s"} currently below cost`}
                      </span>
                    </div>
                  </div>
                  <div className="ci-card-scroll">
                    {lossPlans.length > 0 && (
                      <div className="ci-loss-rules">
                        First check funds you already hold, ranked by lumpsum risk-to-reward and concentration. Only if none is a better home, consider a new fund in the same segment.
                        Exit if that option is clearly better on risk-to-reward or 1.5+ pts ahead on 3Y lumpsum CAGR, or would recover the loss 1+ year faster, plus a weak 1Y return or drop worse than 8%.
                        Hold if this fund is already competitive. Watch if recovery is still plausible. ELSS: check the 3-year lock-in.
                      </div>
                    )}
                    {lossPlans.length === 0 ? (
                      <div className="ci-muted ci-small">Nothing to exit on current profit/loss.</div>
                    ) : (
                      lossPlans.map((row) => (
                        <div
                          key={row.name}
                          className="ci-rank-row ci-loss-row"
                          onClick={() => row.matchedFund && setSelectedFund(row.matchedFund)}
                        >
                          <div className="ci-rank-body">
                            <div className={`ci-rank-name ${row.alert ? "neg" : ""}`}>
                              {row.name}
                              <span className="ci-tag">{row.action}</span>
                            </div>
                            <div className="ci-rank-sub ci-scroll-x">
                              {inr(row.invested)} → {inr(row.value)}
                              {row.facts?.recoveryPct > 0 ? ` · need ${pct(row.facts.recoveryPct).replace("+", "")} to recover` : ""}
                              {" · "}
                              {row.facts?.cagrHorizon || "3Y"} CAGR {pct(row.facts?.cagr)}
                              {row.facts?.currentRatio != null ? (
                                <>
                                  {" · "}
                                  <span className={row.facts.currentRatio < 0.5 ? "ci-neg" : ""}>
                                    R/R {row.facts.currentRatio.toFixed(2)}
                                  </span>
                                </>
                              ) : (
                                ""
                              )}
                              {row.facts?.switchHeld
                                ? ` vs ${row.facts.switchHeld.name} held R/R ${row.facts.switchHeld.ratio?.toFixed(2) ?? "—"}`
                                : ""}
                              {row.facts?.switchSegment &&
                              row.facts.switchSegment.name !== row.facts.switchHeld?.name
                                ? ` · ${row.facts.switchSegment.name} same segment R/R ${row.facts.switchSegment.ratio?.toFixed(2) ?? "—"}`
                                : ""}
                              {row.facts?.yearsSelf != null ? ` · ~${row.facts.yearsSelf.toFixed(1)}y` : ""}
                            </div>
                            <div className="ci-rank-sub ci-scroll-x">{row.summary}</div>
                            {row.facts?.concentrationSkip && (
                              <div className="ci-rank-sub ci-scroll-x">
                                Skipped {row.facts.concentrationSkip.name}: {row.facts.concentrationSkip.note}.
                              </div>
                            )}
                          </div>
                          <span className="ci-neg ci-strong">
                            {inr(row.gain)} · {pct(row.returnPct)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                  {exitCash.count > 0 && sipCandidates[0] && (
                    <div className="ci-muted ci-small ci-loss-foot">
                      {exitCash.count} exit candidate{exitCash.count === 1 ? "" : "s"} could free{" "}
                      {inr(exitCash.value)} and lock in {inr(Math.abs(exitCash.loss))}. Check exit load and tax first, and talk to a financial expert before acting.
                    </div>
                  )}
                  {lossPlans.length > 0 && exitCash.count === 0 && (
                    <div className="ci-muted ci-small ci-loss-foot">
                      No current loss qualifies as an exit. Check lock-in, exit load, and tax before selling, and talk to a financial expert before acting.
                    </div>
                  )}
                </div>
              </div>
            </section>
            )}

            {/* 12M Growth & Category Split (original side-by-side) */}
            <section className="ci-split ci-split-match">
                <div className="ci-card">
                  <div className="ci-card-head">
                    <div>
                      <h3>12-month portfolio growth</h3>
                      <span className="ci-muted ci-small">
                        Line = Portfolio value · Bars = Invested
                      </span>
                    </div>
                    {trend && (
                    <span className="ci-muted ci-small">
                      {trend.change >= 0 ? "+" : ""}
                      {inr(trend.change)} ({pct(trend.changePct)})
                    </span>
                    )}
                  </div>
                  {trend ? (
                  <PlotlyChart
                    data={[
                      {
                        type: "bar",
                        name: "Invested",
                        x: trend.arr.map((m) => m.month.replace(" 20", " '")),
                        y: trend.investedSeries,
                        text: trend.investedSeries.map((v) => inr(v)),
                        textposition: "inside",
                        insidetextanchor: "end",
                        textfont: { size: 9, color: dark ? "#a1a1aa" : "#52525b" },
                        marker: {
                          color: dark ? "rgba(255,255,255,0.12)" : "rgba(24,24,27,0.11)",
                          line: {
                            color: dark ? "rgba(255,255,255,0.18)" : "rgba(24,24,27,0.18)",
                            width: 1,
                          },
                        },
                        hovertemplate: "<b>%{x}</b><br>Invested: %{text}<extra></extra>",
                      },
                      {
                        type: "scatter",
                        mode: "lines+markers+text",
                        name: "Portfolio Value",
                        x: trend.arr.map((m) => m.month.replace(" 20", " '")),
                        y: trend.arr.map((m) => m.valuation),
                        text: trend.arr.map((m) => inr(m.valuation)),
                        textposition: "top center",
                        textfont: { size: 9.5, color: labelColor },
                        cliponaxis: false,
                        line: { color: lineColor, width: 2.2 },
                        marker: { size: 5.5, color: lineColor },
                        hovertemplate: "<b>%{x}</b><br>Value: %{text}<extra></extra>",
                      },
                    ]}
                    layout={{
                      barmode: "overlay",
                      showlegend: true,
                      legend: { orientation: "h", y: -0.18, font: { size: 11 } },
                      margin: { t: 28, r: 22, b: 52, l: 22 },
                      yaxis: { visible: false, rangemode: "tozero" },
                      xaxis: { showgrid: false, tickfont: { size: 10 } },
                    }}
                    style={{ height: "290px" }}
                  />
                  ) : (
                    <ChartUnavailable
                      hint={chartUnavailableHint(casData, "12-month portfolio growth")}
                    />
                  )}
                </div>

              <div className="ci-card ci-card-match">
                <div className="ci-card-fill">
                  <div className="ci-card-head" style={{ alignItems: "center" }}>
                    <h3>Where your money is</h3>
                    <div className="ci-seg">
                      <button
                        className={allocBy === "category" ? "is-on" : ""}
                        onClick={() => setAllocBy("category")}
                      >
                        Category
                      </button>
                      <button
                        className={allocBy === "amc" ? "is-on" : ""}
                        onClick={() => setAllocBy("amc")}
                      >
                        AMC
                      </button>
                    </div>
                  </div>
                  <div className="ci-card-scroll">
                    <div className="ci-alloc">
                      {whereMoney.map((c) => (
                        <div key={c.label} className="ci-alloc-row">
                          <div className="ci-alloc-top">
                            <span>{c.label}</span>
                            <span>
                              <strong>{c.share.toFixed(1)}%</strong>{" "}
                              <span className="ci-muted">· {inr(c.value)}</span>
                            </span>
                          </div>
                          <div className="ci-bar">
                            <div className="ci-bar-fill ci-bg-mono" style={{ width: `${c.share}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Separate 12M Stacked Bar (Left) + Existing Monthly SIPs by Fund (Right) */}
            <section className="ci-split ci-split-match">
                <div className="ci-card">
                  <div className="ci-card-head">
                    <div>
                      <h3>12-month investment by AMC</h3>
                      <span className="ci-muted ci-small">
                        Monthly inflow only · latest exact, prior from active SIPs
                      </span>
                    </div>
                    {trend?.amcSeries?.length > 0 && (
                    <span className="ci-muted ci-small">
                      12M {inr(trend.total12MInvested)}
                    </span>
                    )}
                  </div>
                  {trend?.amcSeries?.length > 0 ? (
                  <PlotlyChart
                    data={[
                      ...trend.amcStackSlots.map((slot, slotIdx) => ({
                        type: "bar",
                        name: `Rank ${slotIdx + 1}`,
                        x: trend.arr.map((m) => m.month.replace(" 20", " '")),
                        y: slot.values,
                        text: slot.labels,
                        textposition: "inside",
                        insidetextanchor: "middle",
                        textangle: 0,
                        constraintext: "inside",
                        textfont: { size: 9, color: dark ? "#d4d4d8" : "#27272a" },
                        marker: {
                          color: "rgba(0,0,0,0)",
                          line: {
                            color: dark ? "#52525b" : "#a1a1aa",
                            width: 1.2,
                          },
                        },
                        customdata: slot.values.map((v, i) => [slot.labels[i], inr(v)]),
                        hovertemplate: "<b>%{customdata[0]}</b><br>%{x}: %{customdata[1]}<extra></extra>",
                      })),
                      {
                        type: "scatter",
                        mode: "text",
                        showlegend: false,
                        hoverinfo: "skip",
                        x: trend.arr.map((m) => m.month.replace(" 20", " '")),
                        y: trend.monthlyTotals,
                        text: trend.monthlyTotals.map((v) => (v > 0 ? inr(v) : "")),
                        textposition: "top center",
                        textfont: { size: 9.5, color: labelColor },
                        cliponaxis: false,
                      },
                    ]}
                    layout={{
                      barmode: "stack",
                      showlegend: false,
                      uniformtext: { minsize: 8, mode: "hide" },
                      margin: { t: 28, r: 16, b: 42, l: 50 },
                      yaxis: {
                        tickprefix: "₹",
                        rangemode: "tozero",
                        tickfont: { size: 10 },
                      },
                      xaxis: { showgrid: false, tickfont: { size: 10 } },
                    }}
                    style={{ height: "340px" }}
                  />
                  ) : (
                    <ChartUnavailable
                      height={340}
                      hint={chartUnavailableHint(casData, "12-month investment by AMC")}
                    />
                  )}
                </div>

                <div className="ci-card ci-card-match">
                  <div className="ci-card-fill">
                    <div className="ci-card-head">
                      <div>
                        <h3>Existing monthly SIPs by fund</h3>
                        <span className="ci-muted ci-small">
                          {monthlySips.rows.length} active SIP fund{monthlySips.rows.length === 1 ? "" : "s"} in this statement
                        </span>
                      </div>
                      <span className="ci-strong" style={{ fontSize: 13.5 }}>
                        {inr(monthlySips.total)} / mo
                      </span>
                    </div>

                    <div className="ci-card-scroll">
                      {monthlySips.rows.length === 0 ? (
                        <p className="ci-muted ci-small" style={{ margin: "12px 0 0" }}>
                          {casData.meta?.statementType === "summary"
                            ? "Summary CAS does not include SIP transactions. Upload a Detailed CAS to see monthly SIPs."
                            : "No SIP transactions found in this statement period."}
                        </p>
                      ) : (
                        <div className="ci-alloc" style={{ marginTop: 4 }}>
                          {monthlySips.rows.map((s) => (
                            <div
                              key={s.name}
                              className="ci-alloc-row"
                              style={{ cursor: s.matchedFund ? "pointer" : "default" }}
                              onClick={() => s.matchedFund && setSelectedFund(s.matchedFund)}
                            >
                              <div className="ci-alloc-top">
                                <span
                                  className={`ci-ellipsis ${holdingAlert.get(s.name) || holdingAlert.get(s.matchedName) ? "neg" : ""}`}
                                  style={{ fontWeight: 500, maxWidth: "66%" }}
                                >
                                  {s.name}
                                </span>
                                <span>
                                  <strong>{inr(s.amount)}</strong>{" "}
                                  <span className="ci-muted">({s.share.toFixed(0)}%)</span>
                                </span>
                              </div>
                              <div className="ci-bar">
                                <div className="ci-bar-fill ci-bg-mono" style={{ width: `${s.share}%` }} />
                              </div>
                              <div className="ci-muted ci-small" style={{ marginTop: 3 }}>
                                {s.amc}
                                {s.category ? ` · ${s.category}` : ""} · {s.count} SIP
                                {s.count > 1 ? "s" : ""}
                                {s.days.length > 0
                                  ? ` (day ${s.days.join(", ")})`
                                  : ""}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
            </section>

            {/* Every Fund at a Glance */}
            <section className="ci-card">
              <div className="ci-card-head-split">
                <div>
                  <h3>All funds ({fundRows.length})</h3>
                  <span className="ci-muted ci-small">
                    Click any fund for detailed returns and NAV history.
                  </span>
                </div>
                <div className="ci-seg">
                  {[
                    ["best", "Best first"],
                    ["worst", "Worst first"],
                    ["biggest", "Largest first"],
                  ].map(([k, l]) => (
                    <button key={k} className={sortBy === k ? "is-on" : ""} onClick={() => setSortBy(k)}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ci-scroll-x">
              <div className="ci-report">
                <div className="ci-report-head">
                  <span>Fund</span>
                  <span>Current / Invested</span>
                  <span>Profit / Loss</span>
                  <span>₹100 is now / Avg NAV</span>
                </div>
                {sortedRows.map((r) => {
                  const w = (Math.abs(r.returnPct) / story.maxAbsReturn) * 100;
                  const inList = r.matchedName ? investedSet.has(r.matchedName) : false;
                  return (
                    <div
                      key={r.name}
                      className="ci-report-row"
                      onClick={() => r.matchedFund && setSelectedFund(r.matchedFund)}
                    >
                      <div className="ci-report-fund">
                        <div className={`ci-report-name ${holdingAlert.get(r.name) ? "neg" : ""}`}>
                          {r.name}
                          {hasCostBasis && <span className="ci-tag">{r.verdict.label}</span>}
                        </div>
                        <div className="ci-muted ci-small">
                          {r.category} · {cagrLabel(r)} · {r.share.toFixed(1)}% share
                          {r.matchedName && (
                            <>
                              {" · "}
                              <button
                                className="ci-link-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleInvested(r.matchedName);
                                }}
                              >
                                {inList ? "Remove" : "+ Watchlist"}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="ci-report-money">
                        <div className="ci-strong">{inr(r.value)}</div>
                        <div className="ci-muted ci-small">{hasCostBasis ? inr(r.invested) : "—"}</div>
                      </div>

                      <div className="ci-report-pl">
                        {hasCostBasis ? (
                          <>
                            <div className="ci-report-pl-top">
                              <span className={`ci-strong ${r.gain >= 0 ? "ci-pos" : "ci-neg"}`}>
                                {r.gain >= 0 ? "+" : ""}
                                {inr(r.gain)}
                              </span>
                              <span className={`ci-small ${r.gain >= 0 ? "ci-pos" : "ci-neg"}`}>
                                {pct(r.returnPct)}
                              </span>
                            </div>
                            <div className="ci-bar">
                              <div
                                className={`ci-bar-fill ${r.gain >= 0 ? "ci-bg-pos" : "ci-bg-neg"}`}
                                style={{ width: `${Math.max(w, 2)}%` }}
                              />
                            </div>
                          </>
                        ) : (
                          <div className="ci-muted ci-small">Upload Summary CAS</div>
                        )}
                      </div>

                      <div className="ci-report-fd">
                        <span className={`ci-small ci-strong ${hasCostBasis && r.gain >= 0 ? "ci-pos" : hasCostBasis ? "ci-neg" : "ci-muted"}`}>
                          {hasCostBasis ? `₹${r.per100.toFixed(0)}` : "—"}
                        </span>
                        <span className="ci-muted ci-small">
                          {r.avgNav && r.nav
                            ? `₹${r.avgNav.toFixed(1)} → ₹${r.nav.toFixed(1)}`
                            : "—"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
              </div>
            </section>

            {/* Watchlist Sync */}
            <section className="ci-card ci-sync">
              <div className="ci-row" style={{ justifyContent: "space-between", width: "100%" }}>
                <div>
                  <strong style={{ fontSize: 13.5 }}>
                    {missing.length === 0 && extras.length === 0
                      ? `Watchlist matches this statement (${statementFundNames.length} funds)`
                      : "Update watchlist from this statement"}
                  </strong>
                  <div className="ci-muted ci-small">
                    {lastSyncResult
                      ? [
                          lastSyncResult.added?.length
                            ? `Added ${lastSyncResult.added.length}`
                            : null,
                          lastSyncResult.removed?.length
                            ? `Removed ${lastSyncResult.removed.length}`
                            : null,
                          lastSyncResult.persisted ? "Saved to your account." : "Updated in this browser.",
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : `${statementFundNames.length} matched fund${statementFundNames.length === 1 ? "" : "s"} in this statement. Add new holdings or remove funds that are no longer on the list.`}
                  </div>
                </div>
                <div className="ci-row">
                  {missing.length > 0 && (
                    <button
                      className="ci-btn ci-btn-primary"
                      disabled={saving}
                      onClick={async () => {
                        const res = await mergeWatchlistFunds(missing);
                        setLastSyncResult({ ...res, syncedAt: new Date().toISOString() });
                      }}
                    >
                      Add {missing.length} missing
                    </button>
                  )}
                  {extras.length > 0 && (
                    <button
                      className="ci-btn"
                      disabled={saving}
                      onClick={async () => {
                        const res = await removeWatchlistFunds(extras);
                        setLastSyncResult({ ...res, syncedAt: new Date().toISOString() });
                      }}
                    >
                      Remove {extras.length} extra
                    </button>
                  )}
                  {(missing.length > 0 || extras.length > 0) && (
                    <button
                      className="ci-btn"
                      disabled={saving}
                      onClick={async () => {
                        const res = await replaceWatchlistFunds(statementFundNames);
                        setLastSyncResult({ ...res, syncedAt: new Date().toISOString() });
                      }}
                    >
                      Use statement list
                    </button>
                  )}
                  {!user && (
                    <button
                      className="ci-btn"
                      onClick={() => signInToSaveStatements(signInAndSaveGuestSession)}
                    >
                      Sign in & Save
                    </button>
                  )}
                </div>
              </div>

              {(missing.length > 0 || extras.length > 0 || unmatchedHoldings.length > 0) && (
                <div className="ci-watch-lists">
                  {missing.length > 0 && (
                    <div>
                      <div className="ci-label">Add from this statement</div>
                      {missing.map((name) => (
                        <div key={name} className="ci-watch-row">
                          <span className="ci-ellipsis">{name}</span>
                          <button
                            type="button"
                            className="ci-link-btn"
                            onClick={() => toggleInvested(name)}
                          >
                            Add
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {extras.length > 0 && (
                    <div>
                      <div className="ci-label">Remove, not in this statement</div>
                      {extras.map((name) => (
                        <div key={name} className="ci-watch-row">
                          <span className="ci-ellipsis">{name}</span>
                          <button
                            type="button"
                            className="ci-link-btn"
                            onClick={() => toggleInvested(name)}
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {unmatchedHoldings.length > 0 && (
                    <div className="ci-muted ci-small">
                      {unmatchedHoldings.length} holding{unmatchedHoldings.length === 1 ? "" : "s"} could not be matched to the fund catalog, so they cannot be added to the watchlist.
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Past 1 Month Transactions (collapsible) */}
            {cashflow.count > 0 && (
              <section className="ci-card">
                <button className="ci-collapse" onClick={() => setShowTx((v) => !v)}>
                  <span>
                    <strong>Past 1 month transactions</strong>{" "}
                    <span className="ci-muted ci-small">
                      · {cashflow.count} {cashflow.count === 1 ? "entry" : "entries"} · {inr(cashflow.totalInvested1M)} invested
                    </span>
                  </span>
                  <ChevronDown
                    size={15}
                    style={{ transform: showTx ? "rotate(180deg)" : "none", transition: "0.2s" }}
                  />
                </button>
                {showTx && (
                  <div className="ci-tx">
                    {recentTxs.map((t, i) => (
                      <div key={i} className="ci-tx-row">
                        <div className="ci-tx-body">
                          <div className="ci-strong ci-ellipsis">
                            {t.scheme.replace(/^[A-Z0-9]+\s*-\s*/, "")}
                          </div>
                          <div className="ci-muted ci-small">
                            {t.date} ·{" "}
                            {t.type === "Redemption"
                              ? "Redeemed"
                              : t.type === "SIP"
                              ? "SIP"
                              : "One-time purchase"}
                          </div>
                        </div>
                        <span className={`ci-strong ${t.amount < 0 ? "ci-neg" : "ci-pos"}`}>
                          {t.amount < 0 ? "-" : "+"}
                          {inr(Math.abs(t.amount), false)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )
      )}
    </div>
  );
}
