/**
 * Client-side Capital Gains Statement (.xlsx / .xls) parser for MFCentral / CAMS / KFintech CGS reports.
 * Runs 100% in the browser using SheetJS (xlsx) — zero server upload.
 */
import * as XLSX from "xlsx";

function toNum(v) {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const cleaned = String(v).replace(/[₹,\s]/g, "").trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function cleanSchemeName(raw) {
  return String(raw || "")
    .replace(/^IN[A-Z0-9]{10}\s*\/\s*/i, "")
    .replace(/\s*-?\s*ISIN\s*:\s*IN[A-Z0-9]{10}/gi, "")
    .replace(/\s+IN[A-Z0-9]{10}\b/gi, "")
    .replace(/\([^)]*formerly[^)]*\)/gi, "")
    .replace(/Equity\(G\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseCgsExcel(arrayBuffer, fileName = "Capital Gains.xlsx") {
  const wb = XLSX.read(arrayBuffer, { type: "array" });

  // 1. Parse Summary sheet
  const summarySheetName =
    wb.SheetNames.find((n) => /^summary$/i.test(n.trim())) || wb.SheetNames[0];
  const summarySheet = wb.Sheets[summarySheetName];
  const summaryRows = XLSX.utils.sheet_to_json(summarySheet, { header: 1, defval: "" });

  let stcg = 0;
  let stcgProceeds = 0;
  let stcgCost = 0;
  let ltcgWithIndex = 0;
  let ltcgWithoutIndex = 0;
  let ltcgProceeds = 0;
  let ltcgCost = 0;
  const quarters = [];

  let headerIdx = -1;
  for (let i = 0; i < summaryRows.length; i++) {
    const first = String(summaryRows[i][0] || "").trim();
    if (/Summary Of Capital Gains/i.test(first)) {
      headerIdx = i;
      break;
    }
  }

  let section = "";
  for (let i = Math.max(0, headerIdx + 1); i < summaryRows.length; i++) {
    const row = summaryRows[i];
    const label = String(row[0] || "").trim();
    if (!label) continue;

    if (/^Short Term Capital Gain$/i.test(label)) {
      section = "st";
      continue;
    }
    if (/^Long Term Capital Gain with Indexation$/i.test(label)) {
      section = "lt_idx";
      continue;
    }
    if (/^Long Term Capital Gain without Indexation$/i.test(label)) {
      section = "lt_noidx";
      continue;
    }

    const totalCol = row.length - 1;
    const totalVal = toNum(row[totalCol]);

    if (/Short Term Capital Gain\/Loss/i.test(label)) {
      stcg = totalVal;
      if (headerIdx >= 0) {
        const hdr = summaryRows[headerIdx];
        for (let c = 1; c < totalCol; c++) {
          const period = String(hdr[c] || "").trim();
          if (period) {
            quarters[c - 1] = { ...(quarters[c - 1] || { period }), stcg: toNum(row[c]) };
          }
        }
      }
    } else if (/LongTermWithIndex-CapitalGain\/Loss/i.test(label)) {
      ltcgWithIndex = totalVal;
    } else if (/LongTermWithOutIndex-CapitalGain\/Loss/i.test(label)) {
      ltcgWithoutIndex = totalVal;
      if (headerIdx >= 0) {
        const hdr = summaryRows[headerIdx];
        for (let c = 1; c < totalCol; c++) {
          const period = String(hdr[c] || "").trim();
          if (period) {
            quarters[c - 1] = { ...(quarters[c - 1] || { period }), ltcg: toNum(row[c]) };
          }
        }
      }
    } else if (/Full Value Consideration/i.test(label)) {
      if (section === "st") stcgProceeds = totalVal;
      else if (section === "lt_noidx") ltcgProceeds += totalVal;
      else if (section === "lt_idx") ltcgProceeds += totalVal;
    } else if (/Cost of Acquisition/i.test(label)) {
      if (section === "st") stcgCost = totalVal;
      else if (section === "lt_noidx") ltcgCost += totalVal;
      else if (section === "lt_idx") ltcgCost += totalVal;
    }
  }

  // 2. Parse Scheme_Level_Summary sheet
  const schemeSheetName = wb.SheetNames.find((n) => /scheme/i.test(n));
  const schemes = [];
  if (schemeSheetName) {
    const sRows = XLSX.utils.sheet_to_json(wb.Sheets[schemeSheetName], { header: 1, defval: "" });
    let sHeadIdx = -1;
    for (let i = 0; i < sRows.length; i++) {
      if (/Scheme Name/i.test(String(sRows[i][0] || ""))) {
        sHeadIdx = i;
        break;
      }
    }
    if (sHeadIdx >= 0) {
      const hdr = sRows[sHeadIdx].map((h) => String(h || "").trim().toLowerCase());
      const colOf = (re, fallback) => {
        const idx = hdr.findIndex((h) => re.test(h));
        return idx >= 0 ? idx : fallback;
      };
      const cCount = colOf(/count/, 1);
      const cOutflow = colOf(/outflow|proceeds|consideration/, 2);
      const cCost = colOf(/net value|cost/, 3);
      const cSt = colOf(/short/, 6);
      const cLtIdx = colOf(/long.*with\s*index/, 7);
      const cLtNoIdx = colOf(/long.*without/, 8);

      for (let i = sHeadIdx + 1; i < sRows.length; i++) {
        const row = sRows[i];
        const rawName = String(row[0] || "").trim();
        if (!rawName || /^total$/i.test(rawName)) continue;

        const isinMatch = rawName.match(/\b(IN[A-Z0-9]{10})\b/i);
        const shortGain = toNum(row[cSt]);
        const longGain = toNum(row[cLtIdx]) + toNum(row[cLtNoIdx]);
        schemes.push({
          isin: isinMatch ? isinMatch[1].toUpperCase() : "",
          schemeName: cleanSchemeName(rawName),
          count: toNum(row[cCount]),
          proceeds: toNum(row[cOutflow]),
          cost: toNum(row[cCost]),
          stcg: Number(shortGain.toFixed(2)),
          ltcg: Number(longGain.toFixed(2)),
          netGain: Number((shortGain + longGain).toFixed(2)),
        });
      }
    }
  }

  // Fallback totals from schemes if Summary sheet had unexpected layout
  const grossLtcg = Number((ltcgWithIndex + ltcgWithoutIndex).toFixed(2));
  const finalLtcg =
    grossLtcg !== 0 || schemes.length === 0
      ? grossLtcg
      : Number(schemes.reduce((s, r) => s + r.ltcg, 0).toFixed(2));
  const finalStcg =
    stcg !== 0 || schemes.length === 0
      ? Number(stcg.toFixed(2))
      : Number(schemes.reduce((s, r) => s + r.stcg, 0).toFixed(2));

  // Under Indian tax rules, Short-Term Capital Loss (STCL) can be set off against LTCG
  const taxableLtcgAfterSetoff =
    finalStcg < 0 ? Math.max(0, Number((finalLtcg + finalStcg).toFixed(2))) : Math.max(0, finalLtcg);

  return {
    fileName,
    parsedAt: new Date().toISOString(),
    summary: {
      stcg: finalStcg,
      stcgProceeds: Number(stcgProceeds.toFixed(2)),
      stcgCost: Number(stcgCost.toFixed(2)),
      ltcg: finalLtcg,
      ltcgProceeds: Number(ltcgProceeds.toFixed(2)),
      ltcgCost: Number(ltcgCost.toFixed(2)),
      netRealisedGain: Number((finalLtcg + finalStcg).toFixed(2)),
      taxableLtcgAfterSetoff,
    },
    quarters: quarters.filter(Boolean),
    schemes: schemes.sort((a, b) => b.ltcg - a.ltcg),
  };
}
