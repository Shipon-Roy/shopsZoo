/**
 * Dashboard-only colour theme helpers (light / dark).
 *
 * The preference is a staff convenience, not a storefront setting: it is
 * stored in `localStorage` under `sz-dashboard-theme` and the `dark` class
 * is only ever applied while a `/dashboard*` route is mounted. Storefront
 * visitors always get the default light theme, even on the same browser.
 */

/** localStorage key holding the staff member's last chosen dashboard theme. */
export const DASHBOARD_THEME_STORAGE_KEY = "sz-dashboard-theme";

/** Class toggled on `<html>` to activate the `.dark` design tokens. */
export const DASHBOARD_THEME_DARK_CLASS = "dark";

export type DashboardTheme = "light" | "dark";

/**
 * Anything other than the literal `"dark"` (absent, legacy, corrupted)
 * falls back to light so a bad localStorage value can never break the UI.
 */
export function parseDashboardTheme(
  value: string | null | undefined,
): DashboardTheme {
  return value === "dark" ? "dark" : "light";
}

/**
 * Blocking pre-paint script injected into `<head>` via `next/script`
 * (`beforeInteractive`).
 *
 * It runs before the browser paints the first frame of a dashboard route,
 * so a saved dark preference never flashes light first. The pathname guard
 * is deliberate: a direct load (or hard refresh) of a storefront URL must
 * not inherit the dashboard theme even though the preference is shared.
 */
export function dashboardThemeInitScript(): string {
  const key = JSON.stringify(DASHBOARD_THEME_STORAGE_KEY);
  const dark = JSON.stringify(DASHBOARD_THEME_DARK_CLASS);
  return `(function(){try{var p=window.location.pathname;if(p!=="/dashboard"&&p.indexOf("/dashboard/")!==0)return;if(window.localStorage.getItem(${key})==="dark"){document.documentElement.classList.add(${dark})}}catch(e){}})();`;
}
