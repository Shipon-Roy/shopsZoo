import { describe, expect, it } from "vitest";

import { SHIPPING } from "@/config/constants";
import { computeTotals } from "./pricing";

/**
 * Checkout pricing — pure, so it is tested without a database. These
 * assertions are the contract behind the cart summary, the checkout
 * page and the totals stamped onto a placed order.
 */
describe("computeTotals", () => {
  it("returns all zeros for an empty cart (no phantom shipping fee)", () => {
    expect(computeTotals([])).toEqual({
      subtotal: 0,
      shippingFee: 0,
      total: 0,
      freeShipping: false,
    });
  });

  it("adds the flat shipping fee below the free-shipping threshold", () => {
    const totals = computeTotals([{ price: 19.99, qty: 2 }]);
    expect(totals.subtotal).toBe(39.98);
    expect(totals.shippingFee).toBe(SHIPPING.FEE);
    // Naive `39.98 + 60` is 99.97999999999999 in IEEE-754; the total
    // must come back as exactly 99.98.
    expect(totals.total).toBe(99.98);
    expect(totals.freeShipping).toBe(false);
  });

  it("waives shipping exactly at the threshold", () => {
    const atThreshold = computeTotals([{ price: SHIPPING.FREE_OVER, qty: 1 }]);
    expect(atThreshold.freeShipping).toBe(true);
    expect(atThreshold.shippingFee).toBe(0);
    expect(atThreshold.total).toBe(SHIPPING.FREE_OVER);
  });

  it("waives shipping above the threshold", () => {
    const above = computeTotals([
      { price: 3000, qty: 2 },
      { price: 500, qty: 1 },
    ]);
    expect(above.subtotal).toBe(6500);
    expect(above.freeShipping).toBe(true);
    expect(above.total).toBe(6500);
  });

  it("rounds float drift to 2 decimal places", () => {
    // 19.99 × 3 = 59.97, + 0.1 + 0.2 → 60.27 exactly; raw float
    // accumulation must never surface as 60.270000000000003.
    const totals = computeTotals([
      { price: 19.99, qty: 3 },
      { price: 0.1, qty: 1 },
      { price: 0.2, qty: 1 },
    ]);
    expect(totals.subtotal).toBe(60.27);
    expect(Number.isInteger(totals.total * 100)).toBe(true);
  });

  it("treats a zero-price line as free merchandise but still ships it", () => {
    const totals = computeTotals([{ price: 0, qty: 5 }]);
    expect(totals.subtotal).toBe(0);
    expect(totals.shippingFee).toBe(SHIPPING.FEE);
    expect(totals.total).toBe(SHIPPING.FEE);
  });

  it("sums multi-quantity lines by unit price", () => {
    const totals = computeTotals([
      { price: 100, qty: 2 },
      { price: 50, qty: 4 },
    ]);
    expect(totals.subtotal).toBe(400);
    expect(totals.total).toBe(400 + SHIPPING.FEE);
  });

  it("applies a custom shipping rule from store settings", () => {
    const below = computeTotals([{ price: 400, qty: 2 }], {
      fee: 80,
      freeOver: 1000,
    });
    expect(below.subtotal).toBe(800);
    expect(below.shippingFee).toBe(80);
    expect(below.total).toBe(880);
    expect(below.freeShipping).toBe(false);

    const atThreshold = computeTotals([{ price: 500, qty: 2 }], {
      fee: 80,
      freeOver: 1000,
    });
    expect(atThreshold.freeShipping).toBe(true);
    expect(atThreshold.shippingFee).toBe(0);
    expect(atThreshold.total).toBe(1000);
  });

  it("treats a zero delivery fee as free shipping on every order", () => {
    const totals = computeTotals([{ price: 10, qty: 1 }], {
      fee: 0,
      freeOver: 5000,
    });
    expect(totals.shippingFee).toBe(0);
    expect(totals.freeShipping).toBe(true);
    expect(totals.total).toBe(10);
  });
});
