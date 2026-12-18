import { describe, expect, it } from "vitest";

import {
  emailSchema,
  loginSchema,
  passwordSchema,
  phoneSchema,
  registerSchema,
} from "./auth.schema";

describe("passwordSchema", () => {
  it("accepts a strong password", () => {
    expect(passwordSchema.safeParse("Shopping2026").success).toBe(true);
  });

  it("rejects short passwords", () => {
    const result = passwordSchema.safeParse("Ab1");
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain("at least 8");
  });

  it("rejects passwords without a number", () => {
    expect(passwordSchema.safeParse("OnlyLetters").success).toBe(false);
  });

  it("rejects passwords without a letter", () => {
    expect(passwordSchema.safeParse("12345678").success).toBe(false);
  });

  it("rejects passwords longer than bcrypt's 72-byte limit", () => {
    expect(passwordSchema.safeParse("A1".repeat(40)).success).toBe(false);
  });
});

describe("emailSchema", () => {
  it("normalizes case and whitespace", () => {
    const result = emailSchema.parse("  User@Example.COM ");
    expect(result).toBe("user@example.com");
  });

  it("rejects malformed addresses", () => {
    expect(emailSchema.safeParse("not-an-email").success).toBe(false);
    expect(emailSchema.safeParse("").success).toBe(false);
  });
});

describe("phoneSchema", () => {
  it("accepts BD-style numbers", () => {
    expect(phoneSchema.safeParse("01712345678").success).toBe(true);
    expect(phoneSchema.safeParse("+880 1712-345678").success).toBe(true);
  });

  it("allows omission", () => {
    expect(phoneSchema.safeParse(undefined).success).toBe(true);
  });

  it("rejects invalid characters", () => {
    expect(phoneSchema.safeParse("call me").success).toBe(false);
  });
});

describe("registerSchema", () => {
  it("accepts a complete payload", () => {
    const result = registerSchema.safeParse({
      name: "Rafiq Hasan",
      email: "rafiq@example.com",
      password: "Secret123",
      phone: "01712345678",
    });
    expect(result.success).toBe(true);
  });

  it("allows omitting the optional phone", () => {
    const result = registerSchema.safeParse({
      name: "Rafiq Hasan",
      email: "rafiq@example.com",
      password: "Secret123",
    });
    expect(result.success).toBe(true);
  });

  it("treats a blank phone as omitted (the form submits an empty input)", () => {
    const result = registerSchema.safeParse({
      name: "Rafiq Hasan",
      email: "rafiq@example.com",
      password: "Secret123",
      phone: "",
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.phone).toBeUndefined();
  });

  it("strips unknown fields instead of persisting them (mass-assignment guard)", () => {
    const result = registerSchema.safeParse({
      name: "Rafiq Hasan",
      email: "rafiq@example.com",
      password: "Secret123",
      role: "super_admin",
      permissions: ["products:delete"],
      isBlocked: false,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).not.toHaveProperty("role");
      expect(result.data).not.toHaveProperty("permissions");
      expect(result.data).not.toHaveProperty("isBlocked");
    }
  });

  it("rejects an attempt to register with a privileged role", () => {
    const result = registerSchema.safeParse({
      name: "Evil",
      email: "evil@example.com",
      password: "Secret123",
      role: "super_admin",
    });

    expect(result.success).toBe(true); // field is stripped, not honoured
    if (result.success) expect("role" in result.data).toBe(false);
  });
});

describe("loginSchema", () => {
  it("requires both fields", () => {
    expect(loginSchema.safeParse({ email: "a@b.com" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "a@b.com", password: "" }).success).toBe(false);
  });

  it("accepts valid credentials", () => {
    expect(
      loginSchema.safeParse({ email: "a@b.com", password: "whatever" }).success,
    ).toBe(true);
  });
});
