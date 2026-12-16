import { defineConfig, devices } from "@playwright/test";
import type { ReporterDescription } from "@playwright/test";

/**
 * Playwright end-to-end configuration (Phase 16 — §8).
 *
 * The suite drives a **production** build (`next build` + `next start`)
 * against the database in `.env.local` — the same code path a real
 * deployment runs, never a dev server with its looser checks.
 *
 * `reuseExistingServer` keeps local runs cheap: if something already
 * answers on the port (your `npm run dev`), Playwright drives that
 * instead of building again. CI always builds fresh.
 *
 * The runner process never guesses credentials: `e2e/global-setup.ts`
 * loads `.env.local` (the Next server loads it itself) and seeds the
 * roles, permission catalogue, super admin and storefront catalogue
 * with the project's own idempotent seed scripts.
 */
const PORT = 3000;
const baseURL = `http://localhost:${PORT}`;

/** CI gets an HTML report to upload on failure; locally, the console. */
const reporter: ReporterDescription[] = process.env.CI
  ? [["list"], ["html", { open: "never" }]]
  : [["list"]];

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  // The lifecycle spec is one ordered story (register → order → book →
  // webhook → deliver) sharing module state, and both specs write to
  // the same database — sequential workers keep runs deterministic.
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run build && npm run start",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
});
