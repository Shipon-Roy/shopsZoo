import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { addWishlistSchema } from "@/lib/validations/cart.schema";
import { addWishlistItem, listWishlist } from "@/services/wishlist.service";

/**
 * `GET /api/wishlist` — the signed-in customer's wishlist (hydrated).
 * `POST /api/wishlist` — save `{ product }`.
 *
 * Wishlists are account-only: guests get 401 and are sent to sign in,
 * which keeps one unambiguous owner per row.
 */

export const GET = withApiHandler(async () => {
  const user = await requireAuth();
  return ok(await listWishlist(user.id));
});

export const POST = withApiHandler(async (req: NextRequest) => {
  const user = await requireAuth();
  const input = addWishlistSchema.parse(await req.json());
  return ok(await addWishlistItem(user.id, input.product));
});
