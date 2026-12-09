import { describe, expect, it } from "vitest";

import { formatPrice, getDiscountPercent, getStockState } from "@/lib/utils/format";

describe("formatPrice", () => {
  it("formats whole amounts with grouping", () => {
    expect(formatPrice(1250)).toBe("৳1,250");
    expect(formatPrice(1234567)).toBe("৳1,234,567");
  });

  it("keeps up to two decimals when present", () => {
    expect(formatPrice(99.5)).toBe("৳99.5");
  });

  it("renders zero as the currency symbol only", () => {
    expect(formatPrice(0)).toBe("৳0");
  });

  it("falls back to zero for invalid input", () => {
    expect(formatPrice(-10)).toBe("৳0");
    expect(formatPrice(Number.NaN)).toBe("৳0");
    expect(formatPrice(Number.POSITIVE_INFINITY)).toBe("৳0");
  });
});

describe("getDiscountPercent", () => {
  it("returns null without a compare-at price", () => {
    expect(getDiscountPercent(100)).toBeNull();
    expect(getDiscountPercent(100, undefined)).toBeNull();
  });

  it("returns null when there is no real discount", () => {
    expect(getDiscountPercent(100, 100)).toBeNull();
    expect(getDiscountPercent(120, 100)).toBeNull();
  });

  it("calculates and rounds the discount", () => {
    expect(getDiscountPercent(50, 100)).toBe(50);
    expect(getDiscountPercent(80, 99)).toBe(19); // 19.19% → 19
    expect(getDiscountPercent(750, 1000)).toBe(25);
  });
});

describe("getStockState", () => {
  it("marks zero (and invalid) stock as out of stock", () => {
    expect(getStockState(0)).toEqual({
      inStock: false,
      lowStock: false,
      label: "Out of stock",
    });
    expect(getStockState(-5).inStock).toBe(false);
    expect(getStockState(Number.NaN).inStock).toBe(false);
  });

  it("flags low stock at five units or fewer", () => {
    const low = getStockState(3);
    expect(low).toEqual({
      inStock: true,
      lowStock: true,
      label: "Only 3 left",
    });
    expect(getStockState(5).lowStock).toBe(true);
    expect(getStockState(6).lowStock).toBe(false);
  });

  it("reports healthy stock as in stock", () => {
    const state = getStockState(42);
    expect(state).toEqual({
      inStock: true,
      lowStock: false,
      label: "In stock",
    });
  });
});
