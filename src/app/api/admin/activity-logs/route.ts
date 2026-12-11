import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { listActivityLogsQuerySchema } from "@/lib/validations/activity-log.schema";
import { listActivityLogs } from "@/services/activity-log.service";

/**
 * GET /api/admin/activity-logs — the read side of the audit trail.
 *
 * Delegable: a moderator holding `activity_logs:view` may read it.
 * Supports `q` (description / target id / actor name or email),
 * `module`, `action`, `from`, `to` (UTC days), `page`, `limit`.
 * Invalid params answer 400. There is deliberately no write or edit
 * endpoint here — rows are append-only (`recordActivity` is the only
 * writer) and there is no delete API for audit data.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("activity_logs", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listActivityLogsQuerySchema.parse(params);

  const { items, meta } = await listActivityLogs(query);

  return okWithMeta(items, meta);
});
