import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { auth, db, googleProvider, isFirebaseConfigured } from "../lib/firebase";
import {
  clearGuestStatementsForAccountSave,
  markGuestStatementsForAccountSave,
} from "../lib/accountSaveIntent";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(isFirebaseConfigured);
  const [authError, setAuthError] = useState(null);

  const [watchlist, setWatchlist] = useState([]);
  const [savedWatchlist, setSavedWatchlist] = useState([]);
  const [watchlistLoaded, setWatchlistLoaded] = useState(!isFirebaseConfigured);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState(null);

  // Only an explicit "Sign in & Save" may write the current guest watchlist
  // into the account that completes Google sign-in.
  const pendingAccountSaveRef = useRef(null);
  const authEpochRef = useRef(0);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      const epoch = ++authEpochRef.current;
      setUser(firebaseUser);
      setAuthError(null);
      setSaveMessage(null);

      if (!firebaseUser) {
        pendingAccountSaveRef.current = null;
        clearGuestStatementsForAccountSave();
        setWatchlist([]);
        setSavedWatchlist([]);
        setWatchlistLoaded(true);
        setAuthLoading(false);
        return;
      }

      // Drop the previous browser session immediately so another account
      // never briefly sees or saves the last user's preferred funds.
      setWatchlist([]);
      setSavedWatchlist([]);
      setWatchlistLoaded(false);

      try {
        const ref = doc(db, "users", firebaseUser.uid);
        const snap = await getDoc(ref);
        if (epoch !== authEpochRef.current) return;

        const remoteList =
          snap.exists() && Array.isArray(snap.data()?.investedFunds)
            ? snap.data().investedFunds
            : [];

        const pendingSave = pendingAccountSaveRef.current;
        pendingAccountSaveRef.current = null;

        if (Array.isArray(pendingSave) && pendingSave.length > 0) {
          const merged = Array.from(new Set([...remoteList, ...pendingSave])).sort();
          await setDoc(
            ref,
            {
              email: firebaseUser.email || "",
              displayName: firebaseUser.displayName || "",
              investedFunds: merged,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
          if (epoch !== authEpochRef.current) return;
          setWatchlist(merged);
          setSavedWatchlist(merged);
          setSaveMessage("Watchlist saved to your account");
          setTimeout(() => setSaveMessage(null), 3500);
        } else {
          setWatchlist(remoteList);
          setSavedWatchlist(remoteList);
        }
      } catch (err) {
        if (epoch !== authEpochRef.current) return;
        console.error("Failed to load watchlist from Firestore:", err);
        const code = err?.code ? ` (${err.code})` : "";
        setAuthError(
          `Could not load saved watchlist${code}: ${err?.message || "Check Firestore rules."}`
        );
        setWatchlist([]);
        setSavedWatchlist([]);
      } finally {
        if (epoch === authEpochRef.current) {
          setWatchlistLoaded(true);
          setAuthLoading(false);
        }
      }
    });

    return () => unsubscribe();
  }, []);

  const hasUnsavedChanges = useMemo(() => {
    if (!user) return watchlist.length > 0;
    if (watchlist.length !== savedWatchlist.length) return true;
    const a = [...watchlist].sort();
    const b = [...savedWatchlist].sort();
    return a.some((v, i) => v !== b[i]);
  }, [user, watchlist, savedWatchlist]);

  const signInWithGoogle = async (pendingFunds = null) => {
    if (Array.isArray(pendingFunds)) {
      pendingAccountSaveRef.current = pendingFunds;
    }
    if (!isFirebaseConfigured || !auth || !googleProvider) {
      setAuthError("Firebase is not configured yet. Add VITE_FIREBASE_* keys in .env.local.");
      return null;
    }
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      return result.user;
    } catch (err) {
      pendingAccountSaveRef.current = null;
      clearGuestStatementsForAccountSave();
      if (err?.code !== "auth/popup-closed-by-user") {
        setAuthError(err?.message || "Google sign-in failed.");
      }
      return null;
    }
  };

  const saveWatchlist = async (explicitList = null) => {
    const toSave = Array.from(new Set(explicitList ?? watchlist)).sort();

    // If guest clicks Save, store their selection and trigger Google Sign-In to persist it.
    // An uploaded CAS/CGS in this browser is saved with that same explicit action.
    if (!user) {
      markGuestStatementsForAccountSave();
      setWatchlist(toSave);
      pendingAccountSaveRef.current = toSave;
      const signedIn = await signInWithGoogle(toSave);
      return Boolean(signedIn);
    }

    if (!isFirebaseConfigured || !db) return false;
    setSaving(true);
    setAuthError(null);
    setSaveMessage(null);
    try {
      await setDoc(
        doc(db, "users", user.uid),
        {
          email: user.email || "",
          displayName: user.displayName || "",
          investedFunds: toSave,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setWatchlist(toSave);
      setSavedWatchlist(toSave);
      setSaveMessage("Watchlist saved");
      setTimeout(() => setSaveMessage(null), 3000);
      return true;
    } catch (err) {
      console.error("Failed to save watchlist to Firestore:", err);
      const code = err?.code ? ` (${err.code})` : "";
      setAuthError(
        `Could not save watchlist${code}: ${err?.message || "Check Firestore rules & permissions."}`
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const signInAndSaveGuestSession = async () => {
    markGuestStatementsForAccountSave();
    if (watchlist.length > 0) return saveWatchlist();
    const signedIn = await signInWithGoogle();
    return Boolean(signedIn);
  };

  const applyGuestWatchlist = (explicitList) => {
    const clean = Array.from(new Set(explicitList)).sort();
    setWatchlist(clean);
  };

  const logout = async () => {
    if (!auth) return;
    pendingAccountSaveRef.current = null;
    clearGuestStatementsForAccountSave();
    await signOut(auth);
    setWatchlist([]);
    setSavedWatchlist([]);
  };

  const toggleWatchlistFund = (fundName) => {
    setWatchlist((prev) => {
      const nextSet = new Set(prev);
      if (nextSet.has(fundName)) nextSet.delete(fundName);
      else nextSet.add(fundName);
      return Array.from(nextSet).sort();
    });
  };

  const clearWatchlist = async () => {
    if (!user) {
      setWatchlist([]);
      return;
    }
    await saveWatchlist([]);
  };

  /**
   * Merges missing funds (e.g., from an uploaded CDSL CAS statement) into the user's
   * preferred watchlist. Automatically persists to Firestore if signed in.
   */
  const persistWatchlist = async (nextList) => {
    const next = Array.from(new Set((nextList || []).filter(Boolean))).sort();
    if (!user) {
      setWatchlist(next);
      return { total: next.length, persisted: false };
    }
    const ok = await saveWatchlist(next);
    return { total: next.length, persisted: ok };
  };

  const mergeWatchlistFunds = async (candidateFunds = []) => {
    const cleanCandidates = Array.from(new Set(candidateFunds.filter(Boolean)));
    const currentSet = new Set(watchlist);
    const missing = cleanCandidates.filter((name) => !currentSet.has(name));

    if (missing.length === 0) {
      return { added: [], total: watchlist.length, persisted: Boolean(user) };
    }

    const merged = Array.from(new Set([...watchlist, ...missing])).sort();
    const saved = await persistWatchlist(merged);
    return { added: missing, total: saved.total, persisted: saved.persisted };
  };

  const removeWatchlistFunds = async (candidateFunds = []) => {
    const removeSet = new Set((candidateFunds || []).filter(Boolean));
    const removed = watchlist.filter((name) => removeSet.has(name));
    if (removed.length === 0) {
      return { removed: [], total: watchlist.length, persisted: Boolean(user) };
    }
    const next = watchlist.filter((name) => !removeSet.has(name));
    const saved = await persistWatchlist(next);
    return { removed, total: saved.total, persisted: saved.persisted };
  };

  const replaceWatchlistFunds = async (candidateFunds = []) => {
    const next = Array.from(new Set((candidateFunds || []).filter(Boolean))).sort();
    const nextSet = new Set(next);
    const added = next.filter((name) => !watchlist.includes(name));
    const removed = watchlist.filter((name) => !nextSet.has(name));
    const saved = await persistWatchlist(next);
    return { added, removed, total: saved.total, persisted: saved.persisted };
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        authLoading,
        authError,
        isFirebaseConfigured,
        watchlist,
        watchlistLoaded,
        hasUnsavedChanges,
        saving,
        saveMessage,
        signInWithGoogle,
        signInAndSaveGuestSession,
        logout,
        toggleWatchlistFund,
        applyGuestWatchlist,
        saveWatchlist,
        clearWatchlist,
        mergeWatchlistFunds,
        removeWatchlistFunds,
        replaceWatchlistFunds,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
