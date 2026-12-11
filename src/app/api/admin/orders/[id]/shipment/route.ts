import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { created } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { bookShipmentSchema } from "@/lib/validations/shipment.schema";
import { bookShipment } from "@/services/shipments.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/orders/[id]/shipment — book a courier shipment.
 *
 * Requires `orders:create_shipment` (delegable). The body only picks
 * the courier (`manual` by default); recipient, address and COD amount
 * are read from the order server-side. Answers 400 when the order is
 * unconfirmed or terminal, 404 for an unknown order, 409 when a
 * shipment already exists (including a lost booking race).
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("orders", "create_shipment");
  const { id } = idParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = bookShipmentSchema.parse(body);

  return created(await bookShipment(id, input, actor, getRequestMeta(req)));
});
