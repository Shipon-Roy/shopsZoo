import { describe, expect, it } from "vitest";

import { trackingParamSchema } from "./shipment.schema";

/**
 * Public tracking path param (Phase 16 — §7).
 *
 * The tracking number is a lookup key compared by exact equality —
 * these tests pin the two jobs of the schema: bounding the length
 * (the model stores at most 64 chars) and rejecting control
 * characters, while accepting every number our couriers actually
 * issue (in-house `SZ-…` hex and arbitrary provider formats).
 */
describe("trackingParamSchema", () => {
  it("accepts in-house and provider tracking numbers", () => {
    for (const value of [
      "SZ-0123456789abcdef", // in-house manual adapter
      "1Z999AA10123456784", // typical courier format
      " TRK 42 ", // surrounding whitespace is trimmed
      "a".repeat(64), // the model's maxlength
    ]) {
      const parsed = trackingParamSchema.safeParse({ trackingNumber: value });
      expect(parsed.success, value).toBe(true);
    }

    expect(
      trackingParamSchema.parse({ trackingNumber: " TRK 42 " }).trackingNumber,
    ).toBe("TRK 42");
  });

  it("rejects empty, oversized or control-character input", () => {
    for (const value of [
      "",
      "   ",
      "a".repeat(65),
      "TRK\u00001", // NUL byte
      "TRK\n1", // newline
      "TRK\u007f", // DEL
    ]) {
      expect(
        trackingParamSchema.safeParse({ trackingNumber: value }).success,
        JSON.stringify(value),
      ).toBe(false);
    }

    expect(trackingParamSchema.safeParse({}).success).toBe(false);
  });
});
