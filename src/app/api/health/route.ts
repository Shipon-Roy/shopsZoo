import { getDbState } from "@/lib/db";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";

/**
 * GET /api/health
 *
 * Reports process and database status. Used by smoke tests, uptime checks
 * and Phase 1 acceptance testing. Never exposes credentials or internals.
 */
export const GET = withApiHandler(async () => {
  return ok({
    status: "ok",
    db: getDbState(),
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    nodeEnv: process.env.NODE_ENV ?? "development",
  });
});
