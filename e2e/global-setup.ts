import { execSync } from "node:child_process";

import { loadLocalEnv } from "../scripts/load-env";

/**
 * Runs once before the suite, in the Playwright runner process.
 *
 * Two jobs, both idempotent so a re-run never duplicates anything:
 *
 *  1. load `.env.local` — the Next server reads it on its own, but the
 *     test workers need the same super-admin credentials and the
 *     `COURIER_WEBHOOK_SECRET` they sign webhook bodies with;
 *  2. seed through the project's own scripts (`seed:admin`,
 *     `seed:catalog`) rather than a parallel fixture implementation,
 *     so E2E runs against exactly the data a fresh deployment has.
 *
 * In CI those variables arrive as job env instead of `.env.local`;
 * `loadLocalEnv()` only fills what is missing and never overrides.
 */
export default function globalSetup(): void {
  loadLocalEnv();

  execSync("npm run seed:admin && npm run seed:catalog", {
    stdio: "inherit",
    env: process.env,
  });
}
