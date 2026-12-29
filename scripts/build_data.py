"""
Creator: @Saket
Email: anshusaketsingh@gmail.com

DuckDB static-payload builder for the Indian Mutual Fund Analytics Dashboard.

Follows the Full-Stack BI Architecture Blueprint (Parquet + DuckDB -> render-ready JSON)
adapted for serverless GitHub Pages hosting (no Flask, Redis, S3, or SSO required):
  1. Fetches star-schema Parquet files from the `indian-mf-analytics-etl` GitHub Release
     (or reads from a local directory during local development).
  2. Executes DuckDB SQL over Parquet to compute:
     - frontend/public/data/manifest.json             (freshness metadata & totals)
     - frontend/public/data/funds.json                (enriched fund catalog with all 8 periods x 4 metrics)
     - frontend/public/data/invested_rank_history.json (12M operational MoM growth, dense rank & NAV trend)
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb
import requests

DEFAULT_RELEASE_BASE = (
    "https://github.com/anshusaketsingh/indian-mf-analytics-etl/releases/download/latest-data"
)

# Exact 14 Invested Mutual Funds inherited from Tableau workbook `Indian Mutual Fund Tracker.twbx`
INVESTED_MUTUAL_FUNDS = [
    "HDFC Defence Fund",
    "HDFC Pharma And Healthcare Fund",
    "Helios Mid Cap Fund",
    "Mahindra Manulife Small Cap Fund",
    "Mirae Asset Large & Midcap Fund",
    "Nippon India ETF Gold Bees",
    "Nippon India Power & Infra Fund",
    "Nippon India Small Cap Fund",
    "Parag Parikh Flexi Cap Fund",
    "Quant Arbitrage Fund",
    "Quant Value Fund",
    "SBI CONTRA Fund",
    "Tata Arbitrage Fund",
    "UTI Nifty 200 Momentum 30 Index Fund",
]

PARQUET_FILES = (
    "MutualFund_Metadata.parquet",
    "Indian_MF_Analytics_NAV.parquet",
    "Indian_Sensex_Holiday.parquet",
)


def _clean_num(val: Any, digits: int = 2) -> float | None:
    if val is None:
        return None
    try:
        f = float(val)
        if math.isnan(f) or math.isinf(f):
            return None
        return round(f, digits)
    except (TypeError, ValueError):
        return None


def _download_file(url: str, dest: Path, token: str | None = None) -> None:
    headers = {"Accept": "application/octet-stream"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    print(f"Downloading {url} -> {dest.name} ...")
    with requests.get(url, headers=headers, stream=True, timeout=180) as resp:
        resp.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in resp.iter_content(chunk_size=1024 * 1024):
                if chunk:
                    f.write(chunk)


def _resolve_parquet_dir(local_dir: str | None, release_base: str, tmp_dir: Path) -> Path:
    if local_dir:
        src = Path(local_dir).expanduser().resolve()
        missing = [f for f in PARQUET_FILES if not (src / f).exists()]
        if missing:
            raise FileNotFoundError(f"Missing Parquet files in {src}: {missing}")
        print(f"Using local Parquet files from: {src}")
        return src

    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    for fname in PARQUET_FILES:
        _download_file(f"{release_base.rstrip('/')}/{fname}", tmp_dir / fname, token=token)
    return tmp_dir


def _normalize_asset_class(asset_class: str | None, fund_name: str | None) -> str:
    """Exact replica of Tableau calculated field `Asset Class`."""
    ac = (asset_class or "").strip()
    name_l = (fund_name or "").lower()
    if ac in ("Equity", "Debt", "Hybrid"):
        return ac
    if ac == "Index/ETF":
        return "Index and ETF"
    if "arbitrage" in name_l:
        return "Hybrid"
    if "equity" in name_l:
        return "Equity"
    if "debt" in name_l:
        return "Debt"
    if "index" in name_l or "etf" in name_l:
        return "Index and ETF"
    return "Hybrid"


def _parse_start_date(start_date_str: Any, start_info_str: Any) -> datetime | None:
    """Parse scheme start date from `Scheme_Start_Date` or `Scheme_Start_Date_Info` JSON."""
    candidates = []
    if start_date_str and str(start_date_str).strip() not in ("", "None", "nan"):
        candidates.append(str(start_date_str).strip())
    if start_info_str and str(start_info_str).strip() not in ("", "None", "nan"):
        raw = str(start_info_str).strip().replace("'", '"')
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict) and parsed.get("date"):
                candidates.append(str(parsed["date"]).strip())
        except Exception:
            pass

    for c in candidates:
        for fmt in ("%d-%m-%Y", "%Y-%m-%d", "%d/%m/%Y"):
            try:
                return datetime.strptime(c[:10], fmt)
            except ValueError:
                continue
    return None


def _compute_age(start_dt: datetime | None, ref_dt: datetime) -> tuple[int | None, str]:
    """Exact replica of Tableau `Mutual Fund Age In Months` and `Mutual Fund Age`."""
    if start_dt is None:
        return None, "N/A"
    months = (ref_dt.year - start_dt.year) * 12 + (ref_dt.month - start_dt.month)
    if months < 0:
        months = 0
    years = ref_dt.year - start_dt.year
    if years > 1:
        label = f"{years} years"
    elif years == 1:
        label = "1 year"
    else:
        label = f"{months} months"
    return months, label


def build_payloads(parquet_dir: Path, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    meta_pq = str(parquet_dir / "MutualFund_Metadata.parquet")
    nav_pq = str(parquet_dir / "Indian_MF_Analytics_NAV.parquet")
    hol_pq = str(parquet_dir / "Indian_Sensex_Holiday.parquet")

    con = duckdb.connect()

    # 1. Latest operational NAV date & total NAV row count
    nav_stats = con.execute(
        f"""
        SELECT
            COUNT(*) AS total_nav_rows,
            MAX(n.NAV_Date) AS latest_nav_date
        FROM read_parquet('{nav_pq}') n
        LEFT JOIN read_parquet('{hol_pq}') h
            ON n.NAV_Date = h.Sensex_Holiday_Date
        WHERE h.Sensex_Holiday_Date IS NULL
          AND n.NAV_Weekday NOT IN ('Saturday', 'Sunday')
        """
    ).fetchone()
    total_nav_rows = int(nav_stats[0] or 0)
    latest_nav_date_obj = nav_stats[1]
    latest_nav_date = str(latest_nav_date_obj) if latest_nav_date_obj else None
    ref_dt = (
        datetime.strptime(latest_nav_date, "%Y-%m-%d")
        if latest_nav_date
        else datetime.now(timezone.utc).replace(tzinfo=None)
    )

    # 2. Query MutualFund_Metadata via DuckDB
    meta_cols = [
        "Scheme_Code",
        "Mutual_Fund_Name",
        "Fund_House",
        "Scheme_Type",
        "Scheme_Category",
        "Fund_Category",
        "Asset_Class",
        "Investment_Plan",
        "Plan_Type",
        "Scheme_Start_Date",
        "Scheme_Start_Date_Info",
        "Current_NAV",
        "Current_NAV_Date",
        # Absolute Return
        "1_Month_Return_Pct",
        "3_Month_Return_Pct",
        "6_Month_Return_Pct",
        "1_Year_Return_Pct",
        "3_Year_Return_Pct",
        "5_Year_Return_Pct",
        "10_Year_Return_Pct",
        "20_Year_Return_Pct",
        # CAGR (Lumpsum)
        "1_Year_CAGR_Pct",
        "3_Year_CAGR_Pct",
        "5_Year_CAGR_Pct",
        "10_Year_CAGR_Pct",
        "20_Year_CAGR_Pct",
        # SIP Return
        "1_Year_SIP_Return_Pct",
        "3_Year_SIP_Return_Pct",
        "5_Year_SIP_Return_Pct",
        "10_Year_SIP_Return_Pct",
        "20_Year_SIP_Return_Pct",
        # SIP XIRR
        "1_Year_SIP_XIRR_Pct",
        "3_Year_SIP_XIRR_Pct",
        "5_Year_SIP_XIRR_Pct",
        "10_Year_SIP_XIRR_Pct",
        "20_Year_SIP_XIRR_Pct",
    ]
    available_cols = {
        r[0]
        for r in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{meta_pq}')").fetchall()
    }
    select_exprs = [
        f'"{c}"' if c in available_cols else f'NULL AS "{c}"'
        for c in meta_cols
    ]
    rows = con.execute(
        f"SELECT {', '.join(select_exprs)} FROM read_parquet('{meta_pq}')"
    ).fetchall()

    invested_set = set(INVESTED_MUTUAL_FUNDS)
    funds_records = []
    # Keep track of primary scheme code per invested fund (prefer Direct + Growth, then ETF, then highest NAV)
    invested_candidates: dict[str, list[tuple[int, str, str]]] = {}

    for row in rows:
        rec = dict(zip(meta_cols, row))
        name = (rec["Mutual_Fund_Name"] or "").strip()
        if not name:
            continue
        code = str(rec["Scheme_Code"] or "").strip()
        fund_category = (rec["Fund_Category"] or "").strip() or "Others"
        inv_plan = (rec["Investment_Plan"] or "").strip() or "Others"
        plan_type = (rec["Plan_Type"] or "").strip() or "Others"
        fund_house = (rec["Fund_House"] or "").strip() or "Unknown"
        asset_class = _normalize_asset_class(rec["Asset_Class"], name)
        start_dt = _parse_start_date(rec["Scheme_Start_Date"], rec["Scheme_Start_Date_Info"])
        age_months, age_label = _compute_age(start_dt, ref_dt)
        is_invested = name in invested_set

        if is_invested:
            priority = (
                0 if (inv_plan == "Direct" and plan_type == "Growth")
                else 1 if (inv_plan == "ETF" and plan_type == "Growth")
                else 2 if inv_plan == "Direct"
                else 3 if inv_plan == "ETF"
                else 4
            )
            invested_candidates.setdefault(name, []).append((priority, code, fund_category))

        funds_records.append(
            {
                "id": code,
                "name": name,
                "fh": fund_house,
                "ac": asset_class,
                "cat": fund_category,
                "ip": inv_plan,
                "pt": plan_type,
                "ageM": age_months,
                "age": age_label,
                "nav": _clean_num(rec["Current_NAV"], 4),
                "navDt": str(rec["Current_NAV_Date"]) if rec["Current_NAV_Date"] else None,
                "inv": is_invested,
                # Compact return arrays in fixed period order: [1M, 3M, 6M, 1Y, 3Y, 5Y, 10Y, 20Y]
                "abs": [
                    _clean_num(rec["1_Month_Return_Pct"]),
                    _clean_num(rec["3_Month_Return_Pct"]),
                    _clean_num(rec["6_Month_Return_Pct"]),
                    _clean_num(rec["1_Year_Return_Pct"]),
                    _clean_num(rec["3_Year_Return_Pct"]),
                    _clean_num(rec["5_Year_Return_Pct"]),
                    _clean_num(rec["10_Year_Return_Pct"]),
                    _clean_num(rec["20_Year_Return_Pct"]),
                ],
                "cagr": [
                    _clean_num(rec["1_Month_Return_Pct"]),
                    _clean_num(rec["3_Month_Return_Pct"]),
                    _clean_num(rec["6_Month_Return_Pct"]),
                    _clean_num(rec["1_Year_CAGR_Pct"]),
                    _clean_num(rec["3_Year_CAGR_Pct"]),
                    _clean_num(rec["5_Year_CAGR_Pct"]),
                    _clean_num(rec["10_Year_CAGR_Pct"]),
                    _clean_num(rec["20_Year_CAGR_Pct"]),
                ],
                "sip": [
                    _clean_num(rec["1_Month_Return_Pct"]),
                    _clean_num(rec["3_Month_Return_Pct"]),
                    _clean_num(rec["6_Month_Return_Pct"]),
                    _clean_num(rec["1_Year_SIP_Return_Pct"]),
                    _clean_num(rec["3_Year_SIP_Return_Pct"]),
                    _clean_num(rec["5_Year_SIP_Return_Pct"]),
                    _clean_num(rec["10_Year_SIP_Return_Pct"]),
                    _clean_num(rec["20_Year_SIP_Return_Pct"]),
                ],
                "xirr": [
                    _clean_num(rec["1_Month_Return_Pct"]),
                    _clean_num(rec["3_Month_Return_Pct"]),
                    _clean_num(rec["6_Month_Return_Pct"]),
                    _clean_num(rec["1_Year_SIP_XIRR_Pct"]),
                    _clean_num(rec["3_Year_SIP_XIRR_Pct"]),
                    _clean_num(rec["5_Year_SIP_XIRR_Pct"]),
                    _clean_num(rec["10_Year_SIP_XIRR_Pct"]),
                    _clean_num(rec["20_Year_SIP_XIRR_Pct"]),
                ],
            }
        )

    # 3. Build Invested Mutual Fund Rank Chart & 12-Month NAV History via DuckDB
    primary_invested_codes: dict[str, str] = {}
    for fname, cands in invested_candidates.items():
        cands.sort(key=lambda x: (x[0], x[1]))
        primary_invested_codes[cands[0][1]] = fname

    rank_series: dict[str, list[dict[str, Any]]] = {}
    nav_series: dict[str, list[dict[str, Any]]] = {}
    months_axis: list[str] = []

    if primary_invested_codes:
        codes_sql = ", ".join(f"'{c}'" for c in primary_invested_codes.keys())
        # Monthly operational NAV, MoM Growth %, and Dense Rank (exact Tableau Rank Chart logic)
        mom_rows = con.execute(
            f"""
            WITH operational_nav AS (
                SELECT
                    n.Scheme_Code,
                    n.NAV_Date,
                    n.NAV,
                    DATE_TRUNC('month', n.NAV_Date) AS nav_month
                FROM read_parquet('{nav_pq}') n
                LEFT JOIN read_parquet('{hol_pq}') h
                    ON n.NAV_Date = h.Sensex_Holiday_Date
                WHERE n.Scheme_Code IN ({codes_sql})
                  AND n.NAV IS NOT NULL
                  AND h.Sensex_Holiday_Date IS NULL
                  AND n.NAV_Weekday NOT IN ('Saturday', 'Sunday')
                  AND n.NAV_Date >= (DATE '{latest_nav_date}' - INTERVAL 15 MONTH)
            ),
            month_end AS (
                SELECT
                    Scheme_Code,
                    nav_month,
                    MAX(NAV_Date) AS eom_date,
                    ARG_MAX(NAV, NAV_Date) AS eom_nav
                FROM operational_nav
                GROUP BY Scheme_Code, nav_month
            ),
            with_mom AS (
                SELECT
                    Scheme_Code,
                    STRFTIME(eom_date, '%Y-%m-%d') AS month_date,
                    STRFTIME(nav_month, '%b %Y') AS month_label,
                    eom_nav,
                    (eom_nav / NULLIF(LAG(eom_nav) OVER (PARTITION BY Scheme_Code ORDER BY nav_month), 0) - 1) * 100.0 AS mom_pct
                FROM month_end
            ),
            ranked AS (
                SELECT
                    Scheme_Code,
                    month_date,
                    month_label,
                    eom_nav,
                    mom_pct,
                    DENSE_RANK() OVER (PARTITION BY month_label ORDER BY mom_pct DESC) AS mom_rank
                FROM with_mom
                WHERE mom_pct IS NOT NULL
                  AND CAST(month_date AS DATE) > (DATE '{latest_nav_date}' - INTERVAL 12 MONTH)
            )
            SELECT Scheme_Code, month_date, month_label, eom_nav, mom_pct, mom_rank
            FROM ranked
            ORDER BY month_date ASC, mom_rank ASC
            """
        ).fetchall()

        seen_months = set()
        for code, mdate, mlabel, eom_nav, mom_pct, mrank in mom_rows:
            fname = primary_invested_codes.get(str(code), str(code))
            if mlabel not in seen_months:
                seen_months.add(mlabel)
                months_axis.append(mlabel)
            rank_series.setdefault(fname, []).append(
                {
                    "date": mdate,
                    "month": mlabel,
                    "nav": _clean_num(eom_nav, 4),
                    "momPct": _clean_num(mom_pct, 2),
                    "rank": int(mrank),
                }
            )

        # Weekly sampled operational NAV series over 3 years for interactive trend charts
        trend_rows = con.execute(
            f"""
            WITH operational_nav AS (
                SELECT
                    n.Scheme_Code,
                    n.NAV_Date,
                    n.NAV,
                    DATE_TRUNC('week', n.NAV_Date) AS nav_week
                FROM read_parquet('{nav_pq}') n
                LEFT JOIN read_parquet('{hol_pq}') h
                    ON n.NAV_Date = h.Sensex_Holiday_Date
                WHERE n.Scheme_Code IN ({codes_sql})
                  AND n.NAV IS NOT NULL
                  AND h.Sensex_Holiday_Date IS NULL
                  AND n.NAV_Weekday NOT IN ('Saturday', 'Sunday')
                  AND n.NAV_Date >= (DATE '{latest_nav_date}' - INTERVAL 3 YEAR)
            )
            SELECT
                Scheme_Code,
                STRFTIME(MAX(NAV_Date), '%Y-%m-%d') AS dt,
                ARG_MAX(NAV, NAV_Date) AS nav
            FROM operational_nav
            GROUP BY Scheme_Code, nav_week
            ORDER BY Scheme_Code, dt ASC
            """
        ).fetchall()

        for code, dt_str, nav_val in trend_rows:
            fname = primary_invested_codes.get(str(code), str(code))
            nav_series.setdefault(fname, []).append(
                {"d": dt_str, "v": _clean_num(nav_val, 4)}
            )

    holiday_count = int(
        con.execute(f"SELECT COUNT(*) FROM read_parquet('{hol_pq}')").fetchone()[0]
    )
    con.close()

    # 4. Write compact JSON payloads
    manifest = {
        "updated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latest_nav_date": latest_nav_date,
        "total_funds": len(funds_records),
        "total_nav_rows": total_nav_rows,
        "total_holidays": holiday_count,
        "default_invested_funds": INVESTED_MUTUAL_FUNDS,
        "periods": [
            "1 Month",
            "3 Months",
            "6 Months",
            "1 Year",
            "3 Years",
            "5 Years",
            "10 Years",
            "20 Years",
        ],
        "metrics": [
            {"key": "abs", "label": "Absolute Return"},
            {"key": "cagr", "label": "CAGR (Lumpsum)"},
            {"key": "sip", "label": "SIP Return"},
            {"key": "xirr", "label": "SIP XIRR"},
        ],
    }

    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, separators=(",", ":")), encoding="utf-8"
    )
    (out_dir / "funds.json").write_text(
        json.dumps(funds_records, separators=(",", ":")), encoding="utf-8"
    )
    (out_dir / "invested_rank_history.json").write_text(
        json.dumps(
            {
                "months": months_axis,
                "rankSeries": rank_series,
                "navSeries": nav_series,
            },
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )

    print(
        f"Built static JSON payloads in {out_dir}:\n"
        f"  - manifest.json (latest NAV: {latest_nav_date}, {total_nav_rows:,} NAV rows)\n"
        f"  - funds.json ({len(funds_records):,} funds)\n"
        f"  - invested_rank_history.json ({len(rank_series)} invested funds, {len(months_axis)} months)"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build DuckDB static JSON payloads for the MF Dashboard")
    parser.add_argument(
        "--local-dir",
        type=str,
        default=None,
        help="Optional local folder containing the 3 Parquet files (skips GitHub Release download).",
    )
    parser.add_argument(
        "--release-base",
        type=str,
        default=DEFAULT_RELEASE_BASE,
        help="Base URL of the GitHub Release containing the Parquet files.",
    )
    parser.add_argument(
        "--out-dir",
        type=str,
        default=str(Path(__file__).resolve().parent.parent / "frontend" / "public" / "data"),
        help="Output directory for generated JSON payloads.",
    )
    args = parser.parse_args()

    with tempfile.TemporaryDirectory() as tmp:
        pq_dir = _resolve_parquet_dir(args.local_dir, args.release_base, Path(tmp))
        build_payloads(pq_dir, Path(args.out_dir))


if __name__ == "__main__":
    main()
