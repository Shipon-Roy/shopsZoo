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
  /** True when the subtotal reached the free-shipping threshold. */
  freeShipping: boolean;
}

/** Float-safe 2dp rounding (0.1 + 0.2 style drift must not leak). */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes cart/order totals from line items.
 *
 * An empty cart is worth exactly zero — no flat fee appears out of
 * nowhere, because there is nothing to ship.
 */
export function computeTotals(lines: PriceLine[]): Totals {
  if (lines.length === 0) {
    return { subtotal: 0, shippingFee: 0, total: 0, freeShipping: false };
  }

  const subtotal = round2(
    lines.reduce((sum, line) => sum + line.price * line.qty, 0),
  );
  const freeShipping = subtotal >= SHIPPING.FREE_OVER;
  const shippingFee = freeShipping ? 0 : SHIPPING.FEE;

  return {
    subtotal,
    shippingFee,
    total: round2(subtotal + shippingFee),
    freeShipping,
  };
}
