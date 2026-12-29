import React, { createContext, useContext, useEffect, useState } from "react";
import { onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { auth, db, googleProvider, isFirebaseConfigured } from "../lib/firebase";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(isFirebaseConfigured);
  const [authError, setAuthError] = useState(null);
  const [watchlist, setWatchlist] = useState([]);
  const [watchlistLoaded, setWatchlistLoaded] = useState(!isFirebaseConfigured);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthError(null);

      if (!firebaseUser) {
        setWatchlist([]);
        setWatchlistLoaded(true);
        setAuthLoading(false);
        return;
      }

      try {
        const ref = doc(db, "users", firebaseUser.uid);
        const snap = await getDoc(ref);
        if (snap.exists() && Array.isArray(snap.data()?.investedFunds)) {
          setWatchlist(snap.data().investedFunds);
        } else {
          setWatchlist([]);
        }
      } catch (err) {
        console.error("Failed to load watchlist from Firestore:", err);
        setAuthError("Could not load saved watchlist.");
        setWatchlist([]);
      } finally {
        setWatchlistLoaded(true);
        setAuthLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  const persistWatchlist = async (nextList, activeUser) => {
    if (!isFirebaseConfigured || !db || !activeUser) return;
    try {
      await setDoc(
        doc(db, "users", activeUser.uid),
        {
          email: activeUser.email || "",
          displayName: activeUser.displayName || "",
          investedFunds: nextList,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      console.error("Failed to save watchlist to Firestore:", err);
      setAuthError("Could not sync watchlist changes.");
    }
  };

  const signInWithGoogle = async () => {
    if (!isFirebaseConfigured || !auth || !googleProvider) {
      setAuthError("Firebase is not configured yet. Add VITE_FIREBASE_* keys in .env.");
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
      const nextArr = Array.from(nextSet).sort();
      persistWatchlist(nextArr, activeUser);
      return nextArr;
    });
  };

  const clearWatchlist = async () => {
    if (!user) return;
    setWatchlist([]);
    await persistWatchlist([], user);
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
        signInWithGoogle,
        logout,
        toggleWatchlistFund,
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
