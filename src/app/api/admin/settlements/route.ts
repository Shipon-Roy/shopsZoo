import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { listSettlementsQuerySchema } from "@/lib/validations/settlement.schema";
import { listSettlements } from "@/services/settlements.service";

/**
 * GET /api/admin/settlements — the COD settlement list for the
 * dashboard (Phase 16 — §7).
 *
 * Delegable: a moderator holding `courier:view` may read it. Supports
 * `q` (order number), `status` (`open|collected|remitted|void`),
 * `page`, `limit`. Invalid params answer 400. Writing a settlement
 * needs the stricter `courier:manage_delivery`.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("courier", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listSettlementsQuerySchema.parse(params);

  const { items, meta } = await listSettlements(query);

  return okWithMeta(items, meta);
});
