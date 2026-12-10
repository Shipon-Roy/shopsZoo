import { describe, expect, it } from "vitest";

import { CART_LIMITS } from "@/config/constants";
import { addToCartSchema, updateCartItemSchema } from "./cart.schema";

const VALID_ID = "64b0000000000000000000aa";

function messages(result: ReturnType<typeof addToCartSchema.safeParse>): string[] {
  if (result.success) return [];
  return result.error.issues.map((issue) => issue.message);
}

describe("addToCartSchema", () => {
  it("requires a product id", () => {
    expect(addToCartSchema.safeParse({}).success).toBe(false);
    expect(addToCartSchema.safeParse({ product: "not-an-id" }).success).toBe(false);
  });

  it("defaults qty to 1 when omitted", () => {
    const parsed = addToCartSchema.parse({ product: VALID_ID });
    expect(parsed.qty).toBe(1);
  });

  it("coerces qty from a form string", () => {
    const parsed = addToCartSchema.parse({ product: VALID_ID, qty: "3" });
    expect(parsed.qty).toBe(3);
    expect(typeof parsed.qty).toBe("number");
  });

  it("rejects zero, negative and fractional quantities", () => {
    expect(addToCartSchema.safeParse({ product: VALID_ID, qty: 0 }).success).toBe(false);
    expect(addToCartSchema.safeParse({ product: VALID_ID, qty: -2 }).success).toBe(false);
    expect(addToCartSchema.safeParse({ product: VALID_ID, qty: 1.5 }).success).toBe(false);
  });

  it(`caps qty at ${CART_LIMITS.MAX_QTY}`, () => {
    expect(
      addToCartSchema.safeParse({ product: VALID_ID, qty: CART_LIMITS.MAX_QTY }).success,
    ).toBe(true);
    expect(
      addToCartSchema.safeParse({ product: VALID_ID, qty: CART_LIMITS.MAX_QTY + 1 }).success,
    ).toBe(false);
    expect(messages(addToCartSchema.safeParse({ product: VALID_ID, qty: 1000 }))).toContain(
      `Quantity must be at most ${CART_LIMITS.MAX_QTY}`,
    );
  });

  it("ignores money-shaped extra keys (the cart never takes prices)", () => {
    const parsed = addToCartSchema.parse({
      product: VALID_ID,
      qty: 2,
      price: 9.99,
      total: 19.98,
    });
    expect(parsed).toEqual({ product: VALID_ID, qty: 2 });
  });
});

describe("updateCartItemSchema", () => {
  it("requires an explicit qty (no default — a PATCH must say what it wants)", () => {
    expect(updateCartItemSchema.safeParse({}).success).toBe(false);
  });

  it("accepts a coerced string within bounds", () => {
    expect(updateCartItemSchema.parse({ qty: "7" })).toEqual({ qty: 7 });
  });

  it("rejects out-of-range quantities", () => {
    expect(updateCartItemSchema.safeParse({ qty: 0 }).success).toBe(false);
    expect(updateCartItemSchema.safeParse({ qty: CART_LIMITS.MAX_QTY + 1 }).success).toBe(false);
  });
});
