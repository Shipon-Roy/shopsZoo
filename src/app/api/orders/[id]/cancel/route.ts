import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { objectIdSchema } from "@/lib/validations/common";
import { ok } from "@/lib/utils/api-response";
import { cancelOrder } from "@/services/orders.service";

/**
 * `POST /api/orders/[id]/cancel` — customer cancellation.
 *
 * Only a `pending` order may be cancelled by its owner (enforced in the
 * service against the state machine); anything else answers 409.
 */

type Ctx = { params: Promise<{ id: string }> };

export const POST = withApiHandler<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireAuth();
  const { id } = await ctx.params;
  objectIdSchema.parse(id);

  const order = await cancelOrder(user, id, {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
    userAgent: req.headers.get("user-agent") ?? undefined,
  });

  return ok(order);
});
