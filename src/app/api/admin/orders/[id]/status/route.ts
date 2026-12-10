import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { ForbiddenError } from "@/lib/errors/api-error";
import { withApiHandler } from "@/lib/errors/handler";
import { hasPermission } from "@/lib/permissions";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { setOrderStatusSchema } from "@/lib/validations/order.schema";
import { updateOrderStatus } from "@/services/orders-admin.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/orders/[id]/status — advance an order through its
 * lifecycle (pending → confirmed → processing → shipped → delivered).
 *
 * Permission split by target:
 * - moving to `cancelled` requires `orders:cancel` (it restocks
 *   inventory — a stronger capability than merely progressing an order);
 * - every other transition requires `orders:update_status`.
 *
 * Authentication runs first (401), then the body is parsed (400), then
 * the exact permission is enforced (403) — the same ordering as the
 * other admin routes. The transition itself must additionally be legal
 * per the state machine (`src/lib/orders/status.ts`); an illegal jump
 * answers 400.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requireAuth();

  const { id } = idParamSchema.parse(await ctx.params);
  const input = setOrderStatusSchema.parse(await req.json());

  // Cancel is gated separately: restocking inventory is not implied by
  // the ordinary "move the order forward" permission.
  const needed = input.status === "cancelled" ? "cancel" : "update_status";
  if (!hasPermission(actor.role, actor.permissions, "orders", needed)) {
    throw new ForbiddenError(`Missing permission: orders:${needed}`);
  }

  const order = await updateOrderStatus(id, input, actor, getRequestMeta(req));

  return ok(order);
});
