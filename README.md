# Indian Mutual Fund Analytics Dashboard

A serverless, live-refreshing BI web application inheriting every view, metric, and rule from `Indian Mutual Fund Tracker.twbx`, built with **React + Vite + Plotly + DuckDB + Parquet** and deployed on **GitHub Pages** (no Flask, Redis, S3, or SSO required).

## Architecture

```mermaid
flowchart LR
    ETL["indian-mf-analytics-etl\n(GitHub Actions Daily ETL)"] --> REL[("GitHub Release\nlatest-data/*.parquet")]
    REL --> DUCK["scripts/build_data.py\n(Python + DuckDB)"]
    DUCK --> JSON["frontend/public/data/*.json\n(Render-Ready Payloads)"]
    JSON --> VITE["React + Vite + Plotly SPA"]
    VITE --> PAGES["GitHub Pages\n(Auto-Deployed Daily)"]
```

## Dashboards Included

1. **Mutual Funds Leaders**
   - Executive KPI strip (active schemes, invested watchlist Top-10 count, average return, top performer)
   - **Invested Mutual Fund Status** (defaults to the 14 funds from Tableau; star any fund to customize in `localStorage`)
   - **8 Category Leaderboards** (Large Cap, Large & Mid Cap, Mid Cap, Small Cap, Flexi Cap, Index & ETF, Thematic & Contra, Arbitrage) with Top 10 + Invested visibility, `▲`/`▼` indicators, and Table/Plotly Bar toggle
2. **Mutual Fund Returns (Details)**
   - Searchable, sortable, filterable full-market table with multi-horizon columns (`1M`–`20Y`), CSV export, and click-to-open **Fund Detail Modal** (4×8 return matrix + Plotly charts)
3. **Invested Rank Chart**
   - Interactive Plotly **12-Month MoM Growth Dense Rank Bump Chart**, **MoM Growth %**, and **3-Year Rebased-to-100 Operational NAV** comparison

## Local Development

```bash
# 1. Build static JSON payloads using DuckDB (from local ETL output or GitHub Release)
python3 -m venv .venv
.venv/bin/pip install -r scripts/requirements.txt
.venv/bin/python scripts/build_data.py --local-dir ../indian-mf-analytics-etl/output

# 2. Run React + Vite dev server
cd frontend
npm install
npm run dev
```

## Setting Up Gmail Watchlist Sync (Firebase Spark — Free)

1. Go to https://console.firebase.google.com → **Create a project** (Spark free plan).
2. **Authentication → Sign-in method**: Enable **Google**, and under **Settings → Authorized domains**, add `localhost` and `anshusaketsingh.github.io`.
3. **Firestore Database → Create database** (Production mode) → paste the rules from `firestore.rules` into the **Rules** tab and publish.
4. **Project Settings → Your apps → Web (`</>`)**: Copy the 6 Firebase config values:
   - **Locally**: copy `frontend/.env.example` to `frontend/.env.local` and paste the values.
   - **GitHub Pages**: add those 6 values under **Repo Settings → Secrets and variables → Actions → Variables** (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`).

## Deploying to GitHub Pages

1. Create a new GitHub repository (e.g., `indian-mf-analytics-dashboard`) and push `main`.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The workflow in `.github/workflows/deploy_dashboard.yml` will build and deploy automatically on every push and Mon–Fri at **12:15 AM IST** (right after the ETL release finishes).
