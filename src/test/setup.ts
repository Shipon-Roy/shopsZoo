/**
 * Global test setup.
 *
 * Runs before each test file is imported, so it is the right place to:
 *  - provide sane defaults for environment variables that modules read at
 *    import time (individual tests can still override with `vi.stubEnv`);
 *  - load `.env.local` so DB-backed suites can find `TEST_MONGODB_URI`.
 *
 * `TEST_MONGODB_URI` (optional) points the integration suite at a dedicated
 * test database — used when mongodb-memory-server cannot run locally, e.g.
 * on Windows hosts missing the VC++ Redistributable. It must always name a
 * `*test*` database; the suite refuses to wipe anything else.
 */
import { loadLocalEnv } from "../../scripts/load-env";

loadLocalEnv();

process.env.NEXTAUTH_SECRET ??= "vitest-nextauth-secret";
process.env.NEXTAUTH_URL ??= "http://localhost:3000";

if (process.env.TEST_MONGODB_URI) {
  process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
}
