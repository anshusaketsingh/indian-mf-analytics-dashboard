import { useEffect, useState } from "react";

function readStored(key, initialValue) {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw == null) return initialValue;
    return JSON.parse(raw);
  } catch {
    return initialValue;
  }
}

/** Keeps a UI selection after the page unmounts during a tab switch. */
export function useSessionState(key, initialValue) {
  const [value, setValue] = useState(() => readStored(key, initialValue));

  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore quota errors */
    }
  }, [key, value]);

  return [value, setValue];
}
