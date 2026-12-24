import { describe, expect, it } from "vitest";

import {
  DASHBOARD_THEME_DARK_CLASS,
  DASHBOARD_THEME_STORAGE_KEY,
  dashboardThemeInitScript,
  parseDashboardTheme,
} from "@/lib/dashboard-theme";

describe("dashboard theme helpers", () => {
  it("parses only the literal 'dark' as dark and everything else as light", () => {
    expect(parseDashboardTheme("dark")).toBe("dark");
    expect(parseDashboardTheme("light")).toBe("light");
    expect(parseDashboardTheme(null)).toBe("light");
    expect(parseDashboardTheme(undefined)).toBe("light");
    expect(parseDashboardTheme("")).toBe("light");
    expect(parseDashboardTheme("DARK")).toBe("light");
    expect(parseDashboardTheme("sepia")).toBe("light");
  });

  it("builds a pre-paint script bound to the shared storage key and dark class", () => {
    const script = dashboardThemeInitScript();

    expect(script).toContain(JSON.stringify(DASHBOARD_THEME_STORAGE_KEY));
    expect(script).toContain(JSON.stringify(DASHBOARD_THEME_DARK_CLASS));
    expect(script).toContain('classList.add');
    expect(script).toContain('getItem(');
  });

  it("guards the script to /dashboard and /dashboard/* routes inside try/catch", () => {
    const script = dashboardThemeInitScript();

    expect(script).toContain('p!=="/dashboard"');
    expect(script).toContain('p.indexOf("/dashboard/")!==0');
    expect(script).toContain("try{");
    expect(script).toContain("catch(e)");
    // Storefront paths must never be mentioned as eligible routes.
    expect(script).not.toMatch(/pathname\s*===\s*"\/"/);
  });
});
