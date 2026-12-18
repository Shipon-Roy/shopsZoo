import { describe, expect, it } from "vitest";

import { updateSettingsSchema } from "@/lib/validations/settings.schema";

describe("updateSettingsSchema", () => {
  it("accepts a partial update", () => {
    const result = updateSettingsSchema.safeParse({ storeName: "Zoo Store" });
    expect(result.success).toBe(true);
  });

  it("accepts blank optional fields as explicit clears", () => {
    const result = updateSettingsSchema.safeParse({
      tagline: "",
      supportEmail: "",
      supportPhone: "",
      address: "",
      announcement: "",
    });
    expect(result.success).toBe(true);
  });

  it("rejects an empty update", () => {
    expect(updateSettingsSchema.safeParse({}).success).toBe(false);
  });

  it("rejects a too-short store name", () => {
    expect(updateSettingsSchema.safeParse({ storeName: "X" }).success).toBe(false);
  });

  it("rejects an invalid support email", () => {
    expect(
      updateSettingsSchema.safeParse({ supportEmail: "not-an-email" }).success,
    ).toBe(false);
  });

  it("rejects an invalid support phone", () => {
    expect(
      updateSettingsSchema.safeParse({ supportPhone: "call me" }).success,
    ).toBe(false);
  });

  it("normalises email case and trims input", () => {
    const result = updateSettingsSchema.safeParse({
      supportEmail: "  Support@Example.COM ",
      tagline: "  Hello  ",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.supportEmail).toBe("support@example.com");
      expect(result.data.tagline).toBe("Hello");
    }
  });
});
