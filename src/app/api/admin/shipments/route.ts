import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { listShipmentsQuerySchema } from "@/lib/validations/shipment.schema";
import { listShipments } from "@/services/shipments.service";

/**
 * GET /api/admin/shipments — the shipment queue for the dashboard.
 *
 * Delegable: a moderator holding `courier:view` may read this list.
 * Supports `q` (tracking number, courier, order number), `status`,
 * `page`, `limit`. Invalid params answer 400.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("courier", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listShipmentsQuerySchema.parse(params);

  const { items, meta } = await listShipments(query);

  return okWithMeta(items, meta);
});
