import { describe, expect, it } from "vitest";

import { ORDER_STATUSES } from "@/config/constants";
import {
  createOrderSchema,
  listMyOrdersQuerySchema,
  listOrdersQuerySchema,
  orderIdParamSchema,
  parseMyOrdersQuery,
  parseOrdersQuery,
  setOrderStatusSchema,
  shippingAddressSchema,
} from "./order.schema";

const VALID_ID = "64b0000000000000000000aa";

const address = {
  fullName: "Rahim Uddin",
  phone: "01712-345678",
  addressLine1: "12 Green Road",
  city: "Dhaka",
  district: "Dhaka",
};

function messages(result: ReturnType<typeof shippingAddressSchema.safeParse>): string[] {
  if (result.success) return [];
  return result.error.issues.map((issue) => issue.message);
}

describe("shippingAddressSchema", () => {
  it("accepts a complete address and applies the country default", () => {
    const parsed = shippingAddressSchema.parse(address);
    expect(parsed.country).toBe("Bangladesh");
    expect(parsed.fullName).toBe("Rahim Uddin");
  });

  it("trims whitespace on every field", () => {
    const parsed = shippingAddressSchema.parse({
      ...address,
      fullName: "  Rahim Uddin  ",
      city: " Dhaka ",
    });
    expect(parsed.fullName).toBe("Rahim Uddin");
    expect(parsed.city).toBe("Dhaka");
  });

  it("requires name, phone, street, city and district", () => {
    expect(shippingAddressSchema.safeParse({}).success).toBe(false);
    for (const field of ["fullName", "phone", "addressLine1", "city", "district"] as const) {
      const result = shippingAddressSchema.safeParse({ ...address, [field]: "" });
      expect(result.success).toBe(false);
    }
  });

  it("rejects a phone containing letters", () => {
    const result = shippingAddressSchema.safeParse({ ...address, phone: "call-me-maybe" });
    expect(result.success).toBe(false);
    expect(messages(result)).toContain("Phone number may contain digits, spaces and dashes");
  });

  it("accepts optional line 2, area, postal code and country when provided", () => {
    const parsed = shippingAddressSchema.parse({
      ...address,
      addressLine2: "Flat 4B",
      area: "Dhanmondi",
      postalCode: "1207",
      country: "Bangladesh",
    });
    expect(parsed.addressLine2).toBe("Flat 4B");
    expect(parsed.area).toBe("Dhanmondi");
    expect(parsed.postalCode).toBe("1207");
  });
});

describe("createOrderSchema", () => {
  it("accepts an address-only body and defaults the payment method", () => {
    const parsed = createOrderSchema.parse({ shippingAddress: address });
    expect(parsed.paymentMethod).toBe("cod");
  });

  it("rejects an unsupported payment method (400, not silently downgraded)", () => {
    const result = createOrderSchema.safeParse({
      shippingAddress: address,
      paymentMethod: "card",
    });
    expect(result.success).toBe(false);
  });

  it("rejects money-shaped keys in the body", () => {
    const parsed = createOrderSchema.parse({
      shippingAddress: address,
      total: 1,
      subtotal: 1,
    });
    expect(parsed).not.toHaveProperty("total");
    expect(parsed).not.toHaveProperty("subtotal");
  });

  it("caps the optional note", () => {
    expect(
      createOrderSchema.safeParse({
        shippingAddress: address,
        note: "x".repeat(501),
      }).success,
    ).toBe(false);
  });
});

describe("orderIdParamSchema", () => {
  it("accepts a 24-hex id and rejects anything else", () => {
    expect(orderIdParamSchema.safeParse({ id: VALID_ID }).success).toBe(true);
    expect(orderIdParamSchema.safeParse({ id: "nope" }).success).toBe(false);
    expect(orderIdParamSchema.safeParse({ id: `${VALID_ID}a` }).success).toBe(false);
  });
});

describe("setOrderStatusSchema", () => {
  it("accepts every known status", () => {
    for (const status of ORDER_STATUSES) {
      expect(setOrderStatusSchema.safeParse({ status }).success).toBe(true);
    }
  });

  it("rejects an unknown status with a readable message", () => {
    const result = setOrderStatusSchema.safeParse({ status: "teleported" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain("Status must be one of");
    }
  });

  it("accepts an optional transition note", () => {
    expect(setOrderStatusSchema.parse({ status: "confirmed", note: "Called customer" })).toEqual({
      status: "confirmed",
      note: "Called customer",
    });
  });
});

describe("order list queries", () => {
  it("defaults the admin query to all statuses, page 1", () => {
    expect(listOrdersQuerySchema.parse({})).toEqual({
      status: "all",
      page: 1,
      limit: 12,
    });
  });

  it("parses valid admin filters strictly", () => {
    const parsed = listOrdersQuerySchema.parse({ q: " SZ-1 ", status: "shipped", page: "3" });
    expect(parsed.q).toBe("SZ-1");
    expect(parsed.status).toBe("shipped");
    expect(parsed.page).toBe(3);
  });

  it("parseOrdersQuery keeps optional filters (schema-shape walk)", () => {
    // Regression: `parse({})` omits optional keys, so iterating the
    // result object silently dropped q/status from the filter.
    const parsed = parseOrdersQuery({ q: "rahim", status: "pending" });
    expect(parsed.q).toBe("rahim");
    expect(parsed.status).toBe("pending");
    expect(parsed.page).toBe(1);
  });

  it("parseOrdersQuery falls back per field instead of throwing", () => {
    const parsed = parseOrdersQuery({ status: "bogus", page: "-4", q: "ok" });
    expect(parsed.status).toBe("all");
    expect(parsed.page).toBe(1);
    expect(parsed.q).toBe("ok");
  });

  it("parseOrdersQuery ignores unknown params", () => {
    const parsed = parseOrdersQuery({ evil: "1", sort: "total" });
    expect(parsed).toEqual({ status: "all", page: 1, limit: 12 });
  });

  it("customer history query parses leniently too", () => {
    expect(parseMyOrdersQuery({})).toEqual({ page: 1, limit: 12 });
    expect(parseMyOrdersQuery({ page: "2", junk: "x" })).toEqual({ page: 2, limit: 12 });
    expect(parseMyOrdersQuery({ page: "NaN" }).page).toBe(1);
    expect(listMyOrdersQuerySchema.safeParse({ page: "NaN" }).success).toBe(false);
  });
});
