import React, { useMemo, useState } from "react";
import { X, Search, Save, ClipboardPaste, CheckCircle2, AlertCircle } from "lucide-react";
import { useAuth } from "../state/AuthContext";
import { useFilters } from "../state/FiltersContext";
import { matchPastedFunds } from "../lib/fundLogic";

/**
 * Slide-over fund picker allowing signed-in users to:
 *  1. Browse & search all mutual funds
 *  2. Copy & paste a list of mutual fund names and auto-match against the DB
 *  3. Explicitly Save Watchlist to Firestore
 */
export default function ManageWatchlistModal({ open, onClose }) {
  const { user, watchlist, applyGuestWatchlist, saveWatchlist, saving } = useAuth();
  const { funds } = useFilters();

  const [mode, setMode] = useState("browse"); // 'browse' | 'paste'
  const [draft, setDraft] = useState(null);
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState("All");

  // Paste importer state
  const [pasteText, setPasteText] = useState("");
  const [matchResult, setMatchResult] = useState(null);

  const uniqueFunds = useMemo(() => {
    const map = new Map();
    for (const f of funds) {
      const existing = map.get(f.name);
      const score =
        f.ip === "Direct" && f.pt === "Growth"
          ? 0
          : f.ip === "ETF" && f.pt === "Growth"
          ? 1
          : f.ip === "Direct"
          ? 2
          : 3;
      if (!existing || score < existing.score) {
        map.set(f.name, { name: f.name, fh: f.fh, cat: f.cat, score });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [funds]);

  const categories = useMemo(() => {
    const s = new Set(uniqueFunds.map((f) => f.cat));
    return ["All", ...Array.from(s).sort()];
  }, [uniqueFunds]);

  if (!open) return null;

  const selectedSet = new Set(draft ?? watchlist);

  const toggleDraft = (name) => {
    const next = new Set(selectedSet);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setDraft(Array.from(next).sort());
  };

  const handleRunMatch = () => {
    const res = matchPastedFunds(pasteText, uniqueFunds);
    setMatchResult(res);
    if (res.matched.length > 0) {
      const next = new Set(selectedSet);
      for (const m of res.matched) next.add(m.dbName);
      setDraft(Array.from(next).sort());
    }
  };

  const handleApplyGuest = () => {
    applyGuestWatchlist(Array.from(selectedSet));
    setDraft(null);
    setPasteText("");
    setMatchResult(null);
    onClose();
  };

  const handleSave = async () => {
    const ok = await saveWatchlist(Array.from(selectedSet));
    if (ok) {
      setDraft(null);
      setPasteText("");
      setMatchResult(null);
      onClose();
    }
  };

  const handleClose = () => {
    setDraft(null);
    setPasteText("");
    setMatchResult(null);
    onClose();
  };

  const q = query.trim().toLowerCase();
  const visibleFunds = uniqueFunds
    .filter((f) => {
      if (catFilter !== "All" && f.cat !== catFilter) return false;
      if (
        q &&
        !f.name.toLowerCase().includes(q) &&
        !f.fh.toLowerCase().includes(q) &&
        !f.cat.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    })
    .slice(0, 120);

  return (
    <div className="drawer-backdrop" onClick={handleClose}>
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <h2>Manage My Mutual Funds</h2>
            <p className="section-sub" style={{ marginTop: 4 }}>
              {user
                ? "Browse or paste your fund list, then click Save to sync with your Google account."
                : "Browse or paste your fund list to preview now. Use Sign in & Save to keep it on your Google account."}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={handleClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="segmented" style={{ alignSelf: "flex-start" }}>
          <button
            type="button"
            className={`seg-btn ${mode === "browse" ? "active" : ""}`}
            onClick={() => setMode("browse")}
          >
            Browse &amp; Search
          </button>
          <button
            type="button"
            className={`seg-btn ${mode === "paste" ? "active" : ""}`}
            onClick={() => setMode("paste")}
          >
            Paste Fund List
          </button>
        </div>

        {/* Selected Chips */}
        <div>
          <div className="section-head" style={{ marginBottom: 8 }}>
            <span className="stat-label">Selected ({selectedSet.size})</span>
            {selectedSet.size > 0 && (
              <button
                type="button"
                className="btn"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => setDraft([])}
              >
                Clear All
              </button>
            )}
          </div>
          {selectedSet.size === 0 ? (
            <p className="section-sub">No funds selected yet.</p>
          ) : (
            <div className="chip-row" style={{ maxHeight: 110, overflowY: "auto" }}>
              {Array.from(selectedSet).map((name) => (
                <span key={name} className="chip active">
                  {name}
                  <button
                    type="button"
                    onClick={() => toggleDraft(name)}
                    style={{
                      border: "none",
                      background: "none",
                      color: "inherit",
                      cursor: "pointer",
                      padding: 0,
                      display: "inline-flex",
                    }}
                    aria-label={`Remove ${name}`}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {mode === "browse" ? (
          <>
            {/* Search & Category Filter */}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <div className="search-box" style={{ flex: 1 }}>
                <Search size={14} />
                <input
                  type="text"
                  className="search-input"
                  style={{ width: "100%" }}
                  placeholder="Search by fund name or AMC..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <select
                className="select-clean"
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {/* Fund List */}
            <div className="surface" style={{ flex: 1, minHeight: 240, overflowY: "auto" }}>
              <table className="fin-table">
                <tbody>
                  {visibleFunds.map((f) => {
                    const checked = selectedSet.has(f.name);
                    return (
                      <tr
                        key={f.name}
                        className={checked ? "is-invested" : ""}
                        onClick={() => toggleDraft(f.name)}
                      >
                        <td style={{ width: 34 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {}}
                            style={{ cursor: "pointer", accentColor: "var(--accent)" }}
                          />
                        </td>
                        <td>
                          <div className="fund-title">{f.name}</div>
                          <div className="fund-meta">
                            {f.fh} · {f.cat}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {visibleFunds.length === 0 && (
                    <tr>
                      <td colSpan={2} className="center-state">
                        No matching funds found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1 }}>
            <textarea
              className="paste-textarea"
              rows={7}
              placeholder={
                "Paste mutual fund names (one per line or comma-separated), e.g.:\nParag Parikh Flexi Cap Fund\nNippon India Small Cap Fund\nHDFC Defence Fund\nSBI Contra Fund"
              }
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
            />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="section-sub">
                Supports numbered lists, bullets, or comma-separated names.
              </span>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!pasteText.trim()}
                onClick={handleRunMatch}
              >
                <ClipboardPaste size={14} /> Find Matching Funds
              </button>
            </div>

            {matchResult && (
              <div
                className="surface"
                style={{ padding: "12px 14px", maxHeight: 240, overflowY: "auto" }}
              >
                <div style={{ display: "flex", gap: 14, fontSize: 12.5, marginBottom: 10 }}>
                  <span className="pos" style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 600 }}>
                    <CheckCircle2 size={14} /> {matchResult.matched.length} matched &amp; added
                  </span>
                  {matchResult.unmatched.length > 0 && (
                    <span className="neg" style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 600 }}>
                      <AlertCircle size={14} /> {matchResult.unmatched.length} not found
                    </span>
                  )}
                </div>

                {matchResult.matched.map((m) => (
                  <div
                    key={m.dbName}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "5px 0",
                      borderBottom: "1px solid var(--border-subtle)",
                      fontSize: 12.5,
                    }}
                  >
                    <div>
                      <div className="fund-title">{m.dbName}</div>
                      {m.matchType === "fuzzy" && (
                        <div className="fund-meta">Matched from “{m.input}”</div>
                      )}
                    </div>
                    <span className="muted" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>
                      {m.cat}
                    </span>
                  </div>
                ))}

                {matchResult.unmatched.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div className="stat-label" style={{ marginBottom: 4 }}>
                      No Match Found
                    </div>
                    {matchResult.unmatched.map((u, idx) => (
                      <div key={idx} className="section-sub neg" style={{ padding: "2px 0" }}>
                        • {u}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Footer Save Bar */}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn" onClick={handleClose}>
            Cancel
          </button>
          {!user ? (
            <>
              <button
                type="button"
                className="btn"
                onClick={handleApplyGuest}
              >
                Use Without Saving ({selectedSet.size})
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || selectedSet.size === 0}
                onClick={handleSave}
              >
                <Save size={14} /> Sign in &amp; Save ({selectedSet.size})
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={handleSave}
            >
              {saving ? (
                "Saving..."
              ) : (
                <>
                  <Save size={14} /> Save Watchlist ({selectedSet.size})
                </>
              )}
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
