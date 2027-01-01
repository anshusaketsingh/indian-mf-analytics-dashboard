import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { doc, getDoc, setDoc, deleteField, serverTimestamp } from "firebase/firestore";
import { db, isFirebaseConfigured } from "../lib/firebase";
import {
  consumeGuestStatementsForAccountSave,
  markGuestStatementsForAccountSave,
} from "../lib/accountSaveIntent";
import { keepHoldingsWithInvestment } from "../lib/cdslParser";
import { useAuth } from "./AuthContext";

const CasContext = createContext(null);
const CAS_STORAGE_KEY = "imf_cdsl_cas_v1";
const CGS_STORAGE_KEY = "imf_cgs_report_v1";
const GUEST_SCOPE = "guest";

function scopedKey(base, uid) {
  return `${base}:${uid || GUEST_SCOPE}`;
}

function loadStored(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveStored(key, data) {
  try {
    if (data) localStorage.setItem(key, JSON.stringify(data));
    else localStorage.removeItem(key);
  } catch {
    /* ignore quota errors */
  }
}

function migrateLegacyStatements(uid) {
  try {
    const legacyCas = loadStored(CAS_STORAGE_KEY);
    const legacyCgs = loadStored(CGS_STORAGE_KEY);
    if (legacyCas && !loadStored(scopedKey(CAS_STORAGE_KEY, uid))) {
      saveStored(scopedKey(CAS_STORAGE_KEY, uid), legacyCas);
    }
    if (legacyCgs && !loadStored(scopedKey(CGS_STORAGE_KEY, uid))) {
      saveStored(scopedKey(CGS_STORAGE_KEY, uid), legacyCgs);
    }
    localStorage.removeItem(CAS_STORAGE_KEY);
    localStorage.removeItem(CGS_STORAGE_KEY);
  } catch {
    /* ignore storage errors */
  }
}

function loadScopedStatements(uid) {
  migrateLegacyStatements(uid);
  return {
    cas: sanitizeCas(loadStored(scopedKey(CAS_STORAGE_KEY, uid))),
    cgs: sanitizeCgs(loadStored(scopedKey(CGS_STORAGE_KEY, uid))),
  };
}

function saveScopedStatements(uid, cas, cgs) {
  saveStored(scopedKey(CAS_STORAGE_KEY, uid), cas);
  saveStored(scopedKey(CGS_STORAGE_KEY, uid), cgs);
}

function clearGuestStatements() {
  saveStored(scopedKey(CAS_STORAGE_KEY, null), null);
  saveStored(scopedKey(CGS_STORAGE_KEY, null), null);
}

function sanitizeCas(data) {
  if (!data) return null;
  return {
    parsedAt: data.parsedAt || new Date().toISOString(),
    meta: {
      periodFrom: data.meta?.periodFrom || "",
      periodTo: data.meta?.periodTo || "",
      asOnDate: data.meta?.asOnDate || "",
      totalValue: data.meta?.totalValue || 0,
      mfFoliosValue: data.meta?.mfFoliosValue || 0,
      dematValue: data.meta?.dematValue || 0,
      folioCount: data.meta?.folioCount || 0,
      source: data.meta?.source || data.source || "",
      statementType: data.meta?.statementType || "",
    },
    summary: data.summary ? JSON.parse(JSON.stringify(data.summary)) : {},
    monthlyValuation: Array.isArray(data.monthlyValuation)
      ? data.monthlyValuation.map((m) => ({
          month: m.month || "",
          valuation: m.valuation ?? 0,
          changeAmount: m.changeAmount ?? null,
          changePct: m.changePct ?? null,
        }))
      : [],
    holdings: keepHoldingsWithInvestment(
      Array.isArray(data.holdings)
        ? data.holdings.map((h) => ({
            schemeCode: h.schemeCode || "",
            schemeName: h.schemeName || "",
            amcName: h.amcName || "",
            isin: h.isin || "",
            units: h.units ?? 0,
            nav: h.nav ?? 0,
            invested: h.invested ?? 0,
            valuation: h.valuation ?? 0,
            pnl: h.pnl ?? 0,
            pnlPct: h.pnlPct ?? 0,
            isActive: Boolean(h.isActive),
          }))
        : []
    ),
    transactions: Array.isArray(data.transactions)
      ? data.transactions.map((t) => {
          // Keep only instalment counter (e.g. "Instalment 4/361") for SIP cadence; strip order/ref IDs
          const instMatch = String(t.description || "").match(
            /(instalment\s+\d+\s*\/\s*\d+|\(\d+\s*\/\s*\d+\))/i
          );
          return {
            date: t.date || "",
            amc: t.amc || "",
            scheme: t.scheme || "",
            isin: t.isin || "",
            type: t.type || "Purchase",
            description: instMatch ? instMatch[1] : t.type || "",
            amount: t.amount ?? 0,
            nav: t.nav ?? null,
            units: t.units ?? null,
          };
        })
      : [],
  };
}

function sanitizeCgs(data) {
  if (!data) return null;
  return {
    parsedAt: data.parsedAt || new Date().toISOString(),
    summary: data.summary ? JSON.parse(JSON.stringify(data.summary)) : {},
    quarters: Array.isArray(data.quarters)
      ? data.quarters.map((q) => ({
          period: q.period || "",
          stcg: q.stcg ?? 0,
          ltcg: q.ltcg ?? 0,
        }))
      : [],
    schemes: Array.isArray(data.schemes)
      ? data.schemes.map((s) => ({
          isin: s.isin || "",
          schemeName: s.schemeName || "",
          count: s.count ?? 0,
          proceeds: s.proceeds ?? 0,
          cost: s.cost ?? 0,
          stcg: s.stcg ?? 0,
          ltcg: s.ltcg ?? 0,
          netGain: s.netGain ?? 0,
        }))
      : [],
  };
}

function sanitizeForFirestore(field, obj) {
  if (!obj) return null;
  return field === "casStatement" ? sanitizeCas(obj) : sanitizeCgs(obj);
}

function sameCas(a, b) {
  if (!a || !b) return false;
  return (
    (a.meta?.asOnDate || "") === (b.meta?.asOnDate || "") &&
    Number(a.meta?.totalValue || 0) === Number(b.meta?.totalValue || 0) &&
    (a.holdings?.length || 0) === (b.holdings?.length || 0)
  );
}

function sameCgs(a, b) {
  if (!a || !b) return false;
  return (
    Number(a.summary?.ltcg || 0) === Number(b.summary?.ltcg || 0) &&
    Number(a.summary?.stcg || 0) === Number(b.summary?.stcg || 0) &&
    (a.schemes?.length || 0) === (b.schemes?.length || 0)
  );
}

export function CasProvider({ children }) {
  const { user, authLoading } = useAuth();
  const uid = user?.uid || null;

  const [casData, setCasDataState] = useState(null);
  const [cgsData, setCgsDataState] = useState(null);
  const [lastSyncResult, setLastSyncResult] = useState(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudError, setCloudError] = useState(null);

  const casRef = useRef(casData);
  const cgsRef = useRef(cgsData);
  casRef.current = casData;
  cgsRef.current = cgsData;

  // Load only the current account's statements. Guest uploads stay local until
  // that person explicitly signs in to save them.
  useEffect(() => {
    if (authLoading) return undefined;

    setLastSyncResult(null);
    setCloudError(null);

    if (!uid) {
      const guest = loadScopedStatements(null);
      setCasDataState(guest.cas);
      setCgsDataState(guest.cgs);
      return undefined;
    }

    const local = loadScopedStatements(uid);
    setCasDataState(local.cas);
    setCgsDataState(local.cgs);

    if (!isFirebaseConfigured || !db) {
      return undefined;
    }

    let cancelled = false;
    async function syncFromCloud() {
      setCloudSyncing(true);
      setCloudError(null);
      let shouldSaveGuest = false;
      try {
        const ref = doc(db, "users", uid);
        const snap = await getDoc(ref);
        if (cancelled) return;

        const remote = snap.exists() ? snap.data() : {};
        const remoteCas = remote?.casStatement || null;
        const remoteCgs = remote?.cgsReport || null;
        const localCas = local.cas;
        const localCgs = local.cgs;
        const guest = loadScopedStatements(null);
        shouldSaveGuest = consumeGuestStatementsForAccountSave();

        let nextCas = localCas;
        let nextCgs = localCgs;
        const pushPayload = {};

        // Plain sign-in loads the account. Guest uploads stay in this browser
        // until the person explicitly chooses Sign in & Save.
        let savedGuestCas = false;
        let savedGuestCgs = false;

        if (shouldSaveGuest && guest.cas) {
          const incoming = sanitizeCas(guest.cas);
          if (remoteCas && !sameCas(sanitizeCas(remoteCas), incoming)) {
            const replace = window.confirm(
              "This Google account already has a saved CAS statement. Replace it with the statement uploaded in this browser?"
            );
            if (replace) {
              nextCas = incoming;
              pushPayload.casStatement = nextCas;
              savedGuestCas = true;
            } else {
              nextCas = sanitizeCas(remoteCas);
            }
          } else {
            nextCas = incoming;
            if (!remoteCas || !sameCas(sanitizeCas(remoteCas), incoming)) {
              pushPayload.casStatement = nextCas;
            }
            savedGuestCas = true;
          }
        } else if (remoteCas) {
          nextCas = sanitizeCas(remoteCas);
        } else if (localCas) {
          nextCas = sanitizeCas(localCas);
        } else {
          nextCas = null;
        }

        if (shouldSaveGuest && guest.cgs) {
          const incoming = sanitizeCgs(guest.cgs);
          if (remoteCgs && !sameCgs(sanitizeCgs(remoteCgs), incoming)) {
            const replace = window.confirm(
              "This Google account already has a saved capital gains report. Replace it with the file uploaded in this browser?"
            );
            if (replace) {
              nextCgs = incoming;
              pushPayload.cgsReport = nextCgs;
              savedGuestCgs = true;
            } else {
              nextCgs = sanitizeCgs(remoteCgs);
            }
          } else {
            nextCgs = incoming;
            if (!remoteCgs || !sameCgs(sanitizeCgs(remoteCgs), incoming)) {
              pushPayload.cgsReport = nextCgs;
            }
            savedGuestCgs = true;
          }
        } else if (remoteCgs) {
          nextCgs = sanitizeCgs(remoteCgs);
        } else if (localCgs) {
          nextCgs = sanitizeCgs(localCgs);
        } else {
          nextCgs = null;
        }

        if (cancelled) {
          if (shouldSaveGuest) markGuestStatementsForAccountSave();
          return;
        }
        setCasDataState(nextCas);
        setCgsDataState(nextCgs);
        saveScopedStatements(uid, nextCas, nextCgs);
        if (savedGuestCas || savedGuestCgs) clearGuestStatements();

        if (Object.keys(pushPayload).length > 0) {
          await setDoc(
            ref,
            { ...pushPayload, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
      } catch (err) {
        console.error("Failed to sync CAS/CGS with Firestore:", err);
        if (shouldSaveGuest) markGuestStatementsForAccountSave();
        if (!cancelled) {
          setCloudError("Could not sync statements with cloud. Kept locally in this browser.");
        }
      } finally {
        if (!cancelled) setCloudSyncing(false);
      }
    }

    syncFromCloud();
    return () => {
      cancelled = true;
    };
  }, [uid, authLoading]);

  const persistFieldToCloud = async (field, value, expectedUid = uid) => {
    if (!expectedUid || expectedUid !== uid || !isFirebaseConfigured || !db) return;
    setCloudSyncing(true);
    setCloudError(null);
    try {
      const ref = doc(db, "users", expectedUid);
      await setDoc(
        ref,
        {
          [field]: value ? sanitizeForFirestore(field, value) : deleteField(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      console.error(`Failed to save ${field} to Firestore:`, err);
      setCloudError("Saved locally, but cloud sync failed.");
    } finally {
      setCloudSyncing(false);
    }
  };

  const setCasData = (data, expectedUid = uid) => {
    if ((expectedUid || null) !== (uid || null)) return false;
    const clean = sanitizeCas(data);
    setCasDataState(clean);
    saveStored(scopedKey(CAS_STORAGE_KEY, uid), clean);
    persistFieldToCloud("casStatement", clean, uid);
    return true;
  };

  const clearCasData = () => {
    setCasDataState(null);
    setLastSyncResult(null);
    saveStored(scopedKey(CAS_STORAGE_KEY, uid), null);
    persistFieldToCloud("casStatement", null, uid);
  };

  const setCgsData = (data, expectedUid = uid) => {
    if ((expectedUid || null) !== (uid || null)) return false;
    const clean = sanitizeCgs(data);
    setCgsDataState(clean);
    saveStored(scopedKey(CGS_STORAGE_KEY, uid), clean);
    persistFieldToCloud("cgsReport", clean, uid);
    return true;
  };

  const clearCgsData = () => {
    setCgsDataState(null);
    saveStored(scopedKey(CGS_STORAGE_KEY, uid), null);
    persistFieldToCloud("cgsReport", null, uid);
  };

  const signInToSaveStatements = async (signInWithGoogle) => {
    markGuestStatementsForAccountSave();
    const signedIn = await signInWithGoogle();
    return signedIn;
  };

  return (
    <CasContext.Provider
      value={{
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
      }}
    >
      {children}
    </CasContext.Provider>
  );
}

export function useCas() {
  const ctx = useContext(CasContext);
  if (!ctx) throw new Error("useCas must be used inside CasProvider");
  return ctx;
}
