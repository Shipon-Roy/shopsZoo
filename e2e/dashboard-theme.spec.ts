import { expect, test } from "@playwright/test";

import { ADMIN_EMAIL, ADMIN_PASSWORD, settle, signIn } from "./helpers";

/**
 * Dashboard-only light/dark theme.
 *
 * Drives the real toggle in the dashboard shell: switching updates <html>
 * and `localStorage`, survives a hard reload, disappears when the staff
 * member visits the storefront (even on a hard load) while keeping the
 * saved preference, and comes back on the next dashboard visit.
 */
test.describe("dashboard theme", () => {
  test("switches between light and dark, persists, and stays out of the storefront", async ({
    page,
  }) => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: 20_000,
    });
    await settle(page);

    const html = page.locator("html");
    const lightButton = page.getByRole("button", { name: "Light", exact: true });
    const darkButton = page.getByRole("button", { name: "Dark", exact: true });

    // Fresh browser context: light by default.
    await expect(html).not.toHaveClass(/\bdark\b/);
    await expect(lightButton).toHaveAttribute("aria-pressed", "true");
    await expect(darkButton).toHaveAttribute("aria-pressed", "false");
    const lightBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );

    // Switch to dark: class, pressed state, persistence, real colour change
    // and native-control colour scheme all follow.
    await darkButton.click();
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(darkButton).toHaveAttribute("aria-pressed", "true");
    await expect(lightButton).toHaveAttribute("aria-pressed", "false");
    expect(
      await page.evaluate(() => localStorage.getItem("sz-dashboard-theme")),
    ).toBe("dark");
    expect(
      await page.evaluate(
        () => getComputedStyle(document.documentElement).colorScheme,
      ),
    ).toBe("dark");
    const darkBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(darkBg).not.toBe(lightBg);

    // Hard reload keeps dark (the pre-paint script + provider agree).
    await page.reload();
    await settle(page);
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(
      page.getByRole("button", { name: "Dark", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    // Client-side navigation to the storefront drops the class but keeps
    // the saved preference.
    await page.getByRole("link", { name: "View storefront" }).click();
    await page.waitForURL((url) => url.pathname === "/", { timeout: 20_000 });
    await settle(page);
    await expect(html).not.toHaveClass(/\bdark\b/);
    expect(
      await page.evaluate(() => localStorage.getItem("sz-dashboard-theme")),
    ).toBe("dark");

    // A hard load of the storefront is light too (pathname guard).
    await page.reload();
    await settle(page);
    await expect(html).not.toHaveClass(/\bdark\b/);
    expect(
      await page.evaluate(() => localStorage.getItem("sz-dashboard-theme")),
    ).toBe("dark");

    // Coming back to the dashboard restores the saved dark preference.
    await page.goto("/dashboard");
    await settle(page);
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(
      page.getByRole("button", { name: "Dark", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    // Switching back to light persists as light.
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect(html).not.toHaveClass(/\bdark\b/);
    await expect(lightButton).toHaveAttribute("aria-pressed", "true");
    expect(
      await page.evaluate(() => localStorage.getItem("sz-dashboard-theme")),
    ).toBe("light");
    expect(
      await page.evaluate(
        () => getComputedStyle(document.documentElement).colorScheme,
      ),
    ).toBe("light");

    await page.reload();
    await settle(page);
    await expect(html).not.toHaveClass(/\bdark\b/);
    await expect(
      page.getByRole("button", { name: "Light", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});
