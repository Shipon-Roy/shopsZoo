import type { Page } from "@playwright/test";

import { loadLocalEnv } from "../scripts/load-env";

// Workers are separate processes from the runner: load `.env.local`
// here too instead of relying on the runner's mutated environment.
loadLocalEnv();

/**
 * Credentials for the account `seed:admin` creates — read from the
 * environment, never hard-coded (the values live in `.env.local`
 * locally and in the CI job's env).
 */
export const ADMIN_EMAIL = requiredEnv("SUPER_ADMIN_EMAIL");
export const ADMIN_PASSWORD = requiredEnv("SUPER_ADMIN_PASSWORD");

/**
 * Password for customers the suite registers. Must satisfy
 * `passwordSchema` (8+ chars, a letter and a number) — the account
 * itself is unique per run, so this constant is not a secret leak.
 */
export const CUSTOMER_PASSWORD = "E2ePass123";

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} is not set — seed the database or export it before running the E2E suite`,
    );
  }
  return value;
}

/** A fresh customer identity per run: registration must never collide. */
export function uniqueEmail(): string {
  return `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

/**
 * Waits for a page to finish loading **and** settling.
 *
 * Next's client router drops a soft navigation issued before the page
 * has settled: the RSC fetch answers 200 but the URL never changes
 * (reproduced while the product-grid prefetch was still in flight —
 * a click after 300 ms loses, after 1.5 s or `networkidle` it wins).
 * Every link click that must navigate therefore waits here first.
 */
export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
}

/**
 * Signs in through the real login form and waits for the role-based
 * redirect (`/dashboard` for staff, `/` for customers).
 */
export async function signIn(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await page.goto("/login");
  await settle(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 20_000,
  });
}
