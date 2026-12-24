"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  DASHBOARD_THEME_DARK_CLASS,
  DASHBOARD_THEME_STORAGE_KEY,
  parseDashboardTheme,
  type DashboardTheme,
} from "@/lib/dashboard-theme";

const THEME_CHANGE_EVENT = "sz-dashboard-theme-change";

interface DashboardThemeContextValue {
  theme: DashboardTheme;
  setTheme: (theme: DashboardTheme) => void;
}

/** Last theme chosen in this tab; only used if localStorage is blocked. */
let fallbackTheme: DashboardTheme = "light";

function applyTheme(theme: DashboardTheme): void {
  document.documentElement.classList.toggle(
    DASHBOARD_THEME_DARK_CLASS,
    theme === "dark",
  );
}

function readStoredTheme(): DashboardTheme {
  try {
    return parseDashboardTheme(
      window.localStorage.getItem(DASHBOARD_THEME_STORAGE_KEY),
    );
  } catch {
    // Storage can be blocked (privacy mode, disabled cookies) — use the
    // in-memory choice for this tab, defaulting to light.
    return fallbackTheme;
  }
}

/**
 * Server HTML is always rendered light; the pre-paint script on `/dashboard*`
 * applies `dark` to `<html>` before paint when the visitor saved dark, and
 * the toggle itself catches up right after hydration. Keeping the server
 * snapshot constant means hydration never disagrees with the streamed HTML.
 */
function getServerTheme(): DashboardTheme {
  return "light";
}

function subscribeToTheme(onStoreChange: () => void): () => void {
  const handleSameTabChange = () => {
    onStoreChange();
  };
  const handleStorage = (event: StorageEvent) => {
    // `key === null` is `localStorage.clear()`.
    if (event.key !== null && event.key !== DASHBOARD_THEME_STORAGE_KEY) {
      return;
    }
    applyTheme(readStoredTheme());
    onStoreChange();
  };

  window.addEventListener(THEME_CHANGE_EVENT, handleSameTabChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, handleSameTabChange);
    window.removeEventListener("storage", handleStorage);
  };
}

/**
 * Keeps the dashboard-only light/dark theme in sync with `<html>` for the
 * lifetime of the dashboard layout.
 *
 * - On mount it applies the saved preference to `<html>` — this restores
 *   dark on client-side navigation from the storefront, where the pre-paint
 *   script does not run again. On unmount (leaving for the storefront) the
 *   `dark` class is removed so the storefront always stays light.
 * - It deliberately holds no React state: toggles read the persisted value
 *   themselves through `useDashboardTheme`, and the server-rendered shell
 *   stays hydration-safe even while streamed Suspense boundaries are still
 *   catching up.
 */
export function DashboardThemeProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    applyTheme(readStoredTheme());
    return () => {
      // The preference belongs to the dashboard; storefront stays light.
      document.documentElement.classList.remove(DASHBOARD_THEME_DARK_CLASS);
    };
  }, []);

  return children;
}

/**
 * Reads the persisted dashboard theme plus a stable setter that updates
 * React subscribers, `<html>` and `localStorage` together. A `storage`
 * listener keeps other open dashboard tabs in sync.
 */
export function useDashboardTheme(): DashboardThemeContextValue {
  const theme = useSyncExternalStore(
    subscribeToTheme,
    readStoredTheme,
    getServerTheme,
  );

  const setTheme = useCallback((next: DashboardTheme) => {
    fallbackTheme = next;
    applyTheme(next);
    try {
      window.localStorage.setItem(DASHBOARD_THEME_STORAGE_KEY, next);
    } catch {
      // Persist failed — the toggle still works for this tab via the
      // in-memory fallback above.
    }
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }, []);

  return useMemo(() => ({ theme, setTheme }), [theme, setTheme]);
}
