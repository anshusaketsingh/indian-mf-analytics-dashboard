import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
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
        const list =
          snap.exists() && Array.isArray(snap.data()?.investedFunds)
            ? snap.data().investedFunds
            : [];
        setWatchlist(list);
        setSavedWatchlist(list);
      } catch (err) {
        console.error("Failed to load watchlist from Firestore:", err);
        setAuthError("Could not load saved watchlist from Firestore.");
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
    if (watchlist.length !== savedWatchlist.length) return true;
    const a = [...watchlist].sort();
    const b = [...savedWatchlist].sort();
    return a.some((v, i) => v !== b[i]);
  }, [watchlist, savedWatchlist]);

  const saveWatchlist = async (explicitList = null) => {
    if (!isFirebaseConfigured || !db || !user) return false;
    const toSave = Array.from(new Set(explicitList ?? watchlist)).sort();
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
      setAuthError(`Could not save watchlist${code}: ${err?.message || "Check Firestore rules & permissions."}`);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const signInWithGoogle = async () => {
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

  const logout = async () => {
    if (!auth) return;
    await signOut(auth);
    setWatchlist([]);
    setSavedWatchlist([]);
  };

  const toggleWatchlistFund = async (fundName) => {
    let activeUser = user;
    if (!activeUser) {
      activeUser = await signInWithGoogle();
      if (!activeUser) return;
    }

    setWatchlist((prev) => {
      const nextSet = new Set(prev);
      if (nextSet.has(fundName)) nextSet.delete(fundName);
      else nextSet.add(fundName);
      return Array.from(nextSet).sort();
    });
  };

  const clearWatchlist = async () => {
    if (!user) return;
    await saveWatchlist([]);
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
        saveWatchlist,
        clearWatchlist,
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
