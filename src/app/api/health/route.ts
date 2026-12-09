import { connectDB, getDbState } from "@/lib/db";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";

/**
 * GET /api/health
 *
 * Reports process and database status. Used by smoke tests, uptime checks
 * and phase acceptance testing. Attempts a real connection (cached after the
 * first call) so `db: "connected"` means an actual round-trip to MongoDB.
 * Never exposes credentials or internals.
 */
export const GET = withApiHandler(async () => {
  // "error" is added locally: it reports a failed connection attempt without
  // changing the shared getDbState() contract.
  let db: "connected" | "connecting" | "disconnected" | "unconfigured" | "error" =
    getDbState();

  if (db !== "unconfigured") {
    try {
      await connectDB();
      db = getDbState();
    } catch {
      db = "error";
    }
  }

  return ok({
    status: "ok",
    db,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    nodeEnv: process.env.NODE_ENV ?? "development",
  });
});
