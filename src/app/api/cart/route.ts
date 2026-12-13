import type { NextRequest, NextResponse } from "next/server";

import { clearGuestCookie, readGuestCookie, writeGuestCookie } from "@/lib/cart/cookie";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { addToCartSchema } from "@/lib/validations/cart.schema";
import {
  addItem,
  clearCart,
  getCart,
  resolveCartContext,
  type CartContext,
} from "@/services/cart.service";

/**
 * `GET /api/cart` — hydrated cart (guests included).
 * `POST /api/cart` — add `{ product, qty? }` (increments an existing line).
 * `DELETE /api/cart` — empty the cart.
 *
 * Guests are addressed by the httpOnly `sz_guest` cookie, which is
 * minted on the first mutation. A signed-in visitor's guest cart is
 * merged into their own cart and the cookie cleared — including on a
 * plain GET, so the first cart page load after sign-in already shows
 * the adopted items.
 */

async function contextFrom(req: NextRequest, mint: boolean): Promise<CartContext> {
  return resolveCartContext({ guestKey: readGuestCookie(req), mint });
}

/** Persists the outcome of a mutation: new guest id, or cookie cleanup. */
function applyCartCookie(res: NextResponse, context: CartContext): NextResponse {
  if (context.minted && context.guestKey) {
    writeGuestCookie(res, context.guestKey);
  } else if (context.merged) {
    clearGuestCookie(res);
  }
  return res;
}

export const GET = withApiHandler(async (req: NextRequest) => {
  const context = await contextFrom(req, false);
  const view = await getCart(context);
  const res = ok(view);
  if (context.merged) clearGuestCookie(res);
  return res;
});

export const POST = withApiHandler(async (req: NextRequest) => {
  const input = addToCartSchema.parse(await req.json());

  const context = await contextFrom(req, true);
  const view = await addItem(context, input.product, input.qty, input.variant);

  return applyCartCookie(ok(view), context);
});

export const DELETE = withApiHandler(async (req: NextRequest) => {
  const context = await contextFrom(req, false);
  const view = await clearCart(context);

  return applyCartCookie(ok(view), context);
});
