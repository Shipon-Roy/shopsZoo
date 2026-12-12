import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { applyCoupon } from "@/lib/orders/pricing";
import { ok } from "@/lib/utils/api-response";
import { validateCouponSchema } from "@/lib/validations/coupon.schema";
import { getCart, resolveCartContext } from "@/services/cart.service";
import { validateCouponForOrder } from "@/services/coupons.service";

/**
 * POST /api/coupons/validate — checkout preview (Phase 11).
 *
 * Signed-in only (checkout itself is). `{ code }` is the entire body:
 * the subtotal comes from the caller's *server-side* cart and the
 * discount is computed by the same pure functions `placeOrder()` uses,
 * so the preview and the final bill can never disagree. The placement
 * path re-validates everything anyway — a coupon disabled or expired
 * between preview and submit still fails there.
 */
export const POST = withApiHandler(async (req: NextRequest) => {
  const actor = await requireAuth();

  const body: unknown = await req.json();
  const { code } = validateCouponSchema.parse(body);

  const context = await resolveCartContext({ guestKey: null, mint: false });
  const cart = await getCart(context);

  const application = await validateCouponForOrder(
    code,
    actor.id,
    cart.totals.subtotal,
  );
  const billed = applyCoupon(cart.totals, application.discountAmount);

  return ok({
    code: application.coupon.code,
    discountType: application.coupon.discountType,
    discountValue: application.coupon.discountValue,
    discountAmount: billed.discount,
    subtotal: cart.totals.subtotal,
    shippingFee: cart.totals.shippingFee,
    total: billed.total,
  });
});
