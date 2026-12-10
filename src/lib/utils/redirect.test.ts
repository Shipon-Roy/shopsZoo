import { describe, expect, it } from "vitest";

import { sanitizeNextPath } from "./redirect";

describe("sanitizeNextPath", () => {
  it("accepts ordinary internal paths", () => {
    expect(sanitizeNextPath("/")).toBe("/");
    expect(sanitizeNextPath("/cart")).toBe("/cart");
    expect(sanitizeNextPath("/checkout")).toBe("/checkout");
    expect(sanitizeNextPath("/orders/SZ-000123")).toBe("/orders/SZ-000123");
    expect(sanitizeNextPath("/products/running-shoes?ref=login")).toBe(
      "/products/running-shoes?ref=login",
    );
    expect(sanitizeNextPath("/dashboard/orders?page=2")).toBe("/dashboard/orders?page=2");
  });

  it("trims surrounding whitespace", () => {
    expect(sanitizeNextPath("  /cart  ")).toBe("/cart");
  });

  it("rejects protocol-relative URLs (open redirect attempts)", () => {
    expect(sanitizeNextPath("//evil.com")).toBeNull();
    expect(sanitizeNextPath("//evil.com/path")).toBeNull();
    expect(sanitizeNextPath("/\\evil.com")).toBeNull();
    expect(sanitizeNextPath("\\\\evil.com")).toBeNull();
  });

  it("rejects absolute and scheme-bearing values", () => {
    expect(sanitizeNextPath("https://evil.com")).toBeNull();
    expect(sanitizeNextPath("javascript:alert(1)")).toBeNull();
    expect(sanitizeNextPath("evil.com")).toBeNull();
    expect(sanitizeNextPath("cart")).toBeNull();
  });

  it("rejects control characters and backslashes", () => {
    expect(sanitizeNextPath("/cart\u0000")).toBeNull();
    expect(sanitizeNextPath("/cart\n")).toBeNull();
    expect(sanitizeNextPath("/car\u001ft")).toBeNull();
    expect(sanitizeNextPath("/car\\t")).toBeNull();
  });

  it("rejects empty, oversized and non-string values", () => {
    expect(sanitizeNextPath("")).toBeNull();
    expect(sanitizeNextPath("   ")).toBeNull();
    expect(sanitizeNextPath(null)).toBeNull();
    expect(sanitizeNextPath(undefined)).toBeNull();
    expect(sanitizeNextPath(`/${"a".repeat(1024)}`)).toBeNull();
  });
});
