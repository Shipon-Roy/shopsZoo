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
      ordersPausedMessage: "",
      facebookUrl: "",
      instagramUrl: "",
      twitterUrl: "",
      youtubeUrl: "",
    });
    expect(result.success).toBe(true);
  });

  it("accepts ordering pause settings and trims the message", () => {
    const result = updateSettingsSchema.safeParse({
      ordersPaused: true,
      ordersPausedMessage: "  Back after Eid  ",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.ordersPaused).toBe(true);
      expect(result.data.ordersPausedMessage).toBe("Back after Eid");
    }
  });

  it("rejects a non-boolean pause flag and an overlong pause message", () => {
    expect(updateSettingsSchema.safeParse({ ordersPaused: "true" }).success).toBe(
      false,
    );
    expect(
      updateSettingsSchema.safeParse({ ordersPausedMessage: "x".repeat(201) })
        .success,
    ).toBe(false);
  });

  it("accepts checkout, order prefix and social settings", () => {
    const result = updateSettingsSchema.safeParse({
      shippingFee: 120,
      freeShippingThreshold: 2500,
      orderPrefix: "zoo",
      facebookUrl: "  https://facebook.com/zoostore  ",
      instagramUrl: "https://instagram.com/zoostore",
      twitterUrl: "https://x.com/zoostore",
      youtubeUrl: "https://youtube.com/@zoostore",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.orderPrefix).toBe("ZOO");
      expect(result.data.facebookUrl).toBe("https://facebook.com/zoostore");
      expect(result.data.shippingFee).toBe(120);
      expect(result.data.freeShippingThreshold).toBe(2500);
    }
  });

  it("allows zero shipping fee and zero free-shipping threshold", () => {
    const result = updateSettingsSchema.safeParse({
      shippingFee: 0,
      freeShippingThreshold: 0,
    });
    expect(result.success).toBe(true);
  });

  it("rejects negative or excessive shipping numbers", () => {
    expect(updateSettingsSchema.safeParse({ shippingFee: -1 }).success).toBe(false);
    expect(updateSettingsSchema.safeParse({ shippingFee: 100001 }).success).toBe(false);
    expect(
      updateSettingsSchema.safeParse({ freeShippingThreshold: -1 }).success,
    ).toBe(false);
    expect(
      updateSettingsSchema.safeParse({ freeShippingThreshold: 1000001 }).success,
    ).toBe(false);
  });

  it("rejects malformed order prefixes", () => {
    expect(updateSettingsSchema.safeParse({ orderPrefix: "S" }).success).toBe(false);
    expect(updateSettingsSchema.safeParse({ orderPrefix: "TOOLONG" }).success).toBe(false);
    expect(updateSettingsSchema.safeParse({ orderPrefix: "SZ!" }).success).toBe(false);
  });

  it("rejects non-http(s) social links", () => {
    expect(
      updateSettingsSchema.safeParse({ facebookUrl: "javascript:alert(1)" }).success,
    ).toBe(false);
    expect(
      updateSettingsSchema.safeParse({ instagramUrl: "instagram.com/store" }).success,
    ).toBe(false);
    expect(
      updateSettingsSchema.safeParse({ twitterUrl: "ftp://example.com/store" }).success,
    ).toBe(false);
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
