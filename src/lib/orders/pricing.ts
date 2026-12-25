import { SHIPPING } from "@/config/constants";

/**
 * Pure checkout pricing.
 *
 * Every number the customer sees — cart summary, checkout page, the
 * placed order — is computed here from hydrated product prices. The
 * client never sends money: totals in a request body are ignored
 * outright (see `orders.service.ts`).
 */

export interface PriceLine {
  /** Unit price in store currency (already hydrated from the Product). */
  price: number;
  qty: number;
}

export interface Totals {
  subtotal: number;
  shippingFee: number;
  total: number;
  /** True when the subtotal reached the free-shipping threshold (or the fee is 0). */
  freeShipping: boolean;
}

/**
 * Shipping rule the pricing functions apply. The dashboard settings store
 * supplies `fee` (`shippingFee`) and `freeOver` (`freeShippingThreshold`);
 * the defaults come from `SHIPPING` so a fresh install works unchanged.
 */
export interface ShippingRule {
  fee: number;
  freeOver: number;
}

export const DEFAULT_SHIPPING_RULE: ShippingRule = {
  fee: SHIPPING.FEE,
  freeOver: SHIPPING.FREE_OVER,
};

/** Float-safe 2dp rounding (0.1 + 0.2 style drift must not leak). */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The coupon rules the pricing functions need (a subset of the model). */
export interface CouponRules {
  discountType: "fixed" | "percentage";
  /** Fixed amount, or percentage 1–100. */
  discountValue: number;
  /** Cap for percentage coupons. */
  maxDiscount?: number;
}

/**
 * Computes the discount a coupon grants on a subtotal (Phase 11).
 *
 * - `fixed` → the face value, never more than the subtotal;
 * - `percentage` → `subtotal × value / 100`, capped by `maxDiscount`
 *   and by the subtotal.
 *
 * The free-shipping threshold is evaluated on the **pre-discount**
 * subtotal (see `computeTotals` callers) — applying a coupon can never
 * *remove* free shipping that the cart already qualified for.
 */
export function computeDiscount(subtotal: number, coupon: CouponRules): number {
  if (subtotal <= 0) return 0;

  const raw =
    coupon.discountType === "fixed"
      ? coupon.discountValue
      : (subtotal * coupon.discountValue) / 100;

  const capped =
    coupon.discountType === "percentage" && coupon.maxDiscount != null
      ? Math.min(raw, coupon.maxDiscount)
      : raw;

  return round2(Math.max(0, Math.min(capped, subtotal)));
}

/**
 * Applies a validated discount to computed totals (Phase 11).
 *
 * The discount is clamped to the subtotal (a coupon can never make the
 * order negative) and `shippingFee`/`freeShipping` are left exactly as
 * `computeTotals()` set them — the free-shipping threshold was
 * evaluated on the pre-discount subtotal, so redeeming a coupon can
 * only ever *keep* shipping free, never revoke it.
 */
export function applyCoupon(
  totals: Totals,
  discount: number,
): { discount: number; total: number } {
  const discountAmount = round2(Math.max(0, Math.min(discount, totals.subtotal)));
  const payable = round2(totals.subtotal - discountAmount);
  return {
    discount: discountAmount,
    total: round2(payable + totals.shippingFee),
  };
}

/**
 * Computes cart/order totals from line items.
 *
 * An empty cart is worth exactly zero — no flat fee appears out of
 * nowhere, because there is nothing to ship. `shipping` defaults to the
 * code constants; database-backed callers pass the store settings rule so
 * a dashboard edit changes the cart, checkout preview and placed orders
 * together.
 */
export function computeTotals(
  lines: PriceLine[],
  shipping: ShippingRule = DEFAULT_SHIPPING_RULE,
): Totals {
  if (lines.length === 0) {
    return { subtotal: 0, shippingFee: 0, total: 0, freeShipping: false };
  }

  const subtotal = round2(
    lines.reduce((sum, line) => sum + line.price * line.qty, 0),
  );
  // A zero fee means delivery is free store-wide; `freeShipping` is true
  // so the cart view never asks the customer to "add more for free shipping".
  const freeShipping = shipping.fee <= 0 || subtotal >= shipping.freeOver;
  const shippingFee = freeShipping ? 0 : shipping.fee;

  return {
    subtotal,
    shippingFee,
    total: round2(subtotal + shippingFee),
    freeShipping,
  };
}
