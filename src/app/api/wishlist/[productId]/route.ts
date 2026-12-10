import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { objectIdSchema } from "@/lib/validations/common";
import { ok } from "@/lib/utils/api-response";
import { removeWishlistItem } from "@/services/wishlist.service";

/**
 * `DELETE /api/wishlist/[productId]` — unsave a product.
 *
 * Keyed by product id (not a row id) so the client can toggle without
 * first fetching row ids; removing something that is not saved answers
 * 404.
 */

type Ctx = { params: Promise<{ productId: string }> };

export const DELETE = withApiHandler<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireAuth();
  const { productId } = await ctx.params;
  objectIdSchema.parse(productId);

  return ok(await removeWishlistItem(user.id, productId));
});
