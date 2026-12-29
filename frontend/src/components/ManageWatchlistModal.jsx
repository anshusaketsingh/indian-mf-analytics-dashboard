import React, { useMemo, useState } from "react";
import { X, Search, Check, Save } from "lucide-react";
import { useAuth } from "../state/AuthContext";
import { useFilters } from "../state/FiltersContext";

/**
 * Slide-over fund picker allowing signed-in users to search, select,
 * and explicitly save their personal mutual fund watchlist to Firestore.
 */
export default function ManageWatchlistModal({ open, onClose }) {
  const { watchlist, saveWatchlist, saving } = useAuth();
  const { funds } = useFilters();

  const [draft, setDraft] = useState(null);
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState("All");

  // Unique mutual fund names (Direct/ETF Growth preferred)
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

  const handleSave = async () => {
    const ok = await saveWatchlist(Array.from(selectedSet));
    if (ok) {
      setDraft(null);
      onClose();
    }
  };

  const handleClose = () => {
    setDraft(null);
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
              Select your invested funds and click Save to sync with your Google account.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={handleClose} aria-label="Close">
            <X size={16} />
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
            <div className="chip-row">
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
        <div className="surface" style={{ flex: 1, minHeight: 260, overflowY: "auto" }}>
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

        {/* Footer Save Bar */}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn" onClick={handleClose}>
            Cancel
          </button>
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
        </div>
      </aside>
    </div>
  );
}
