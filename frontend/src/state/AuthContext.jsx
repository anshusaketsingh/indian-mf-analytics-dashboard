import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { auth, db, googleProvider, isFirebaseConfigured } from "../lib/firebase";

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

  // Holds guest selections made before signing in so they auto-save on login
  const guestDraftRef = useRef([]);

  useEffect(() => {
    if (!user) {
      guestDraftRef.current = watchlist;
    }
  }, [user, watchlist]);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthError(null);
      setSaveMessage(null);

      if (!firebaseUser) {
        setWatchlist([]);
        setSavedWatchlist([]);
        setWatchlistLoaded(true);
        setAuthLoading(false);
        return;
      }

      try {
        const ref = doc(db, "users", firebaseUser.uid);
        const snap = await getDoc(ref);
        const remoteList =
          snap.exists() && Array.isArray(snap.data()?.investedFunds)
            ? snap.data().investedFunds
            : [];

        const pendingGuest = guestDraftRef.current || [];
        if (pendingGuest.length > 0) {
          const merged = Array.from(new Set([...remoteList, ...pendingGuest])).sort();
          guestDraftRef.current = [];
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
          setWatchlist(merged);
          setSavedWatchlist(merged);
          setSaveMessage("Watchlist saved to your account");
          setTimeout(() => setSaveMessage(null), 3500);
        } else {
          setWatchlist(remoteList);
          setSavedWatchlist(remoteList);
        }
      } catch (err) {
        console.error("Failed to load watchlist from Firestore:", err);
        const code = err?.code ? ` (${err.code})` : "";
        setAuthError(
          `Could not load saved watchlist${code}: ${err?.message || "Check Firestore rules."}`
        );
        setWatchlist([]);
        setSavedWatchlist([]);
      } finally {
        setWatchlistLoaded(true);
        setAuthLoading(false);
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
      guestDraftRef.current = pendingFunds;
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
      if (err?.code !== "auth/popup-closed-by-user") {
        setAuthError(err?.message || "Google sign-in failed.");
      }
      return null;
    }
  };

  const saveWatchlist = async (explicitList = null) => {
    const toSave = Array.from(new Set(explicitList ?? watchlist)).sort();

    // If guest clicks Save, store their selection and trigger Google Sign-In to persist it
    if (!user) {
      setWatchlist(toSave);
      guestDraftRef.current = toSave;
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

  const applyGuestWatchlist = (explicitList) => {
    const clean = Array.from(new Set(explicitList)).sort();
    setWatchlist(clean);
    guestDraftRef.current = clean;
  };

  const logout = async () => {
    if (!auth) return;
    guestDraftRef.current = [];
    await signOut(auth);
    setWatchlist([]);
    setSavedWatchlist([]);
  };

  const toggleWatchlistFund = (fundName) => {
    setWatchlist((prev) => {
      const nextSet = new Set(prev);
      if (nextSet.has(fundName)) nextSet.delete(fundName);
      else nextSet.add(fundName);
      const nextArr = Array.from(nextSet).sort();
      if (!user) guestDraftRef.current = nextArr;
      return nextArr;
    });
  };

  const clearWatchlist = async () => {
    if (!user) {
      setWatchlist([]);
      guestDraftRef.current = [];
      return;
    }
    await saveWatchlist([]);
  };

  /**
   * Merges missing funds (e.g., from an uploaded CDSL CAS statement) into the user's
   * preferred watchlist. Automatically persists to Firestore if signed in.
   */
  const mergeWatchlistFunds = async (candidateFunds = []) => {
    const cleanCandidates = Array.from(new Set(candidateFunds.filter(Boolean)));
    const currentSet = new Set(watchlist);
    const missing = cleanCandidates.filter((name) => !currentSet.has(name));

    if (missing.length === 0) {
      return { added: [], total: watchlist.length, persisted: Boolean(user) };
    }

    const merged = Array.from(new Set([...watchlist, ...missing])).sort();

    if (!user) {
      setWatchlist(merged);
      guestDraftRef.current = merged;
      return { added: missing, total: merged.length, persisted: false };
    }

    const ok = await saveWatchlist(merged);
    return { added: missing, total: merged.length, persisted: ok };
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
        logout,
        toggleWatchlistFund,
        applyGuestWatchlist,
        saveWatchlist,
        clearWatchlist,
        mergeWatchlistFunds,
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
