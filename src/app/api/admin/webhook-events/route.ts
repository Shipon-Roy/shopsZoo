import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { listWebhookEventsQuerySchema } from "@/lib/validations/webhook.schema";
import { listWebhookEvents } from "@/services/webhooks.service";

/**
 * GET /api/admin/webhook-events — the raw courier webhook log for the
 * dashboard (Phase 16 — §7).
 *
 * Delegable: a moderator holding `courier:view` may read it. Supports
 * `q` (event id, tracking number, type, provider), `status`
 * (`received|processed|ignored|failed`), `provider`, `page`, `limit`.
 * Invalid params answer 400. Payloads are not inlined (see
 * `listWebhookEvents`).
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("courier", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listWebhookEventsQuerySchema.parse(params);

  const { items, meta } = await listWebhookEvents(query);

  return okWithMeta(items, meta);
});
