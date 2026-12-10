import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { objectIdSchema } from "@/lib/validations/common";
import { ok } from "@/lib/utils/api-response";
import { getCustomerOrder } from "@/services/orders.service";

/**
 * `GET /api/orders/[id]` — one order owned by the caller.
 *
 * Orders belonging to someone else answer 404 (not 403): the API never
 * confirms that an id exists for another account.
 */

type Ctx = { params: Promise<{ id: string }> };

export const GET = withApiHandler<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireAuth();
  const { id } = await ctx.params;
  objectIdSchema.parse(id);

  return ok(await getCustomerOrder(user.id, id));
});
