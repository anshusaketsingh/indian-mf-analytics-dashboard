import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { doc, getDoc, setDoc, deleteField, serverTimestamp } from "firebase/firestore";
import { db, isFirebaseConfigured } from "../lib/firebase";
import { useAuth } from "./AuthContext";

const CasContext = createContext(null);
const CAS_STORAGE_KEY = "imf_cdsl_cas_v1";
const CGS_STORAGE_KEY = "imf_cgs_report_v1";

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
    holdings: Array.isArray(data.holdings)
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
      : [],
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

function isNewer(a, b) {
  if (!a) return false;
  if (!b) return true;
  const ta = a.parsedAt ? Date.parse(a.parsedAt) : 0;
  const tb = b.parsedAt ? Date.parse(b.parsedAt) : 0;
  return ta > tb;
}

export function CasProvider({ children }) {
  const { user } = useAuth();

  const [casData, setCasDataState] = useState(() => sanitizeCas(loadStored(CAS_STORAGE_KEY)));
  const [cgsData, setCgsDataState] = useState(() => sanitizeCgs(loadStored(CGS_STORAGE_KEY)));
  const [lastSyncResult, setLastSyncResult] = useState(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudError, setCloudError] = useState(null);

  const prevUidRef = useRef(null);
  const casRef = useRef(casData);
  const cgsRef = useRef(cgsData);
  casRef.current = casData;
  cgsRef.current = cgsData;

  // Sync with Firestore whenever Google auth state changes
  useEffect(() => {
    const uid = user?.uid || null;
    const prevUid = prevUidRef.current;
    prevUidRef.current = uid;

    // Explicit sign-out: clear local cache (data stays safely in Firestore for next login)
    if (!uid) {
      if (prevUid) {
        setCasDataState(null);
        setCgsDataState(null);
        setLastSyncResult(null);
        saveStored(CAS_STORAGE_KEY, null);
        saveStored(CGS_STORAGE_KEY, null);
      }
      setCloudError(null);
      return;
    }

    if (!isFirebaseConfigured || !db) return;

    let cancelled = false;
    async function syncFromCloud() {
      setCloudSyncing(true);
      setCloudError(null);
      try {
        const ref = doc(db, "users", uid);
        const snap = await getDoc(ref);
        if (cancelled) return;

        const remote = snap.exists() ? snap.data() : {};
        const remoteCas = remote?.casStatement || null;
        const remoteCgs = remote?.cgsReport || null;
        const localCas = casRef.current;
        const localCgs = cgsRef.current;

        const pushPayload = {};

        // Reconcile CAS statement (newest wins; always strip PII)
        if (remoteCas && (!localCas || !isNewer(localCas, remoteCas))) {
          const clean = sanitizeCas(remoteCas);
          setCasDataState(clean);
          saveStored(CAS_STORAGE_KEY, clean);
        } else if (localCas && (!remoteCas || isNewer(localCas, remoteCas))) {
          pushPayload.casStatement = sanitizeCas(localCas);
        }

        // Reconcile Capital Gains report (newest wins; always strip PII)
        if (remoteCgs && (!localCgs || !isNewer(localCgs, remoteCgs))) {
          const clean = sanitizeCgs(remoteCgs);
          setCgsDataState(clean);
          saveStored(CGS_STORAGE_KEY, clean);
        } else if (localCgs && (!remoteCgs || isNewer(localCgs, remoteCgs))) {
          pushPayload.cgsReport = sanitizeCgs(localCgs);
        }

        if (Object.keys(pushPayload).length > 0) {
          await setDoc(
            ref,
            { ...pushPayload, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
      } catch (err) {
        console.error("Failed to sync CAS/CGS with Firestore:", err);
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
  }, [user]);

  const persistFieldToCloud = async (field, value) => {
    if (!user?.uid || !isFirebaseConfigured || !db) return;
    setCloudSyncing(true);
    setCloudError(null);
    try {
      const ref = doc(db, "users", user.uid);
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

  const setCasData = (data) => {
    const clean = sanitizeCas(data);
    setCasDataState(clean);
    saveStored(CAS_STORAGE_KEY, clean);
    persistFieldToCloud("casStatement", clean);
  };

  const clearCasData = () => {
    setCasDataState(null);
    setLastSyncResult(null);
    saveStored(CAS_STORAGE_KEY, null);
    persistFieldToCloud("casStatement", null);
  };

  const setCgsData = (data) => {
    const clean = sanitizeCgs(data);
    setCgsDataState(clean);
    saveStored(CGS_STORAGE_KEY, clean);
    persistFieldToCloud("cgsReport", clean);
  };

  const clearCgsData = () => {
    setCgsDataState(null);
    saveStored(CGS_STORAGE_KEY, null);
    persistFieldToCloud("cgsReport", null);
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
