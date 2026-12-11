import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { setShipmentStatusSchema } from "@/lib/validations/shipment.schema";
import { updateShipmentStatus } from "@/services/shipments.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/shipments/[id]/status — advance a shipment through
 * its courier lifecycle (booked → in_transit → out_for_delivery →
 * delivered, `failed` recoverable).
 *
 * Requires `courier:manage_delivery` (delegable). The transition must
 * additionally be legal per the state machine
 * (`src/lib/shipments/status.ts`); a no-op or illegal jump answers
 * 400 with `details.allowed`, and a lost race answers 409.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("courier", "manage_delivery");
  const { id } = idParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = setShipmentStatusSchema.parse(body);

  return ok(await updateShipmentStatus(id, input, actor, getRequestMeta(req)));
});
