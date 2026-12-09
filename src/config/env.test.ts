import { afterEach, describe, expect, it, vi } from "vitest";

const VALID_URI = "mongodb+srv://user:pass@cluster0.mongodb.net/shopszoo";

function loadEnvWith(env: Record<string, string | undefined>) {
  vi.resetModules();
  vi.stubEnv("MONGODB_URI", env.MONGODB_URI ?? "");
  vi.stubEnv("NEXTAUTH_SECRET", env.NEXTAUTH_SECRET ?? "");
  vi.stubEnv("NEXTAUTH_URL", env.NEXTAUTH_URL ?? "");
  vi.stubEnv("NODE_ENV", env.NODE_ENV ?? "test");
  // Remove anything else that could leak between tests.
  return import("./env");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("env validation", () => {
  it("accepts a valid configuration", async () => {
    const { getEnv } = await loadEnvWith({
      MONGODB_URI: VALID_URI,
      NEXTAUTH_SECRET: "test-secret",
    });

    const env = getEnv();
    expect(env.MONGODB_URI).toBe(VALID_URI);
    expect(env.NODE_ENV).toBe("test");
    expect(Object.isFrozen(env)).toBe(true);
  });

  it("rejects a missing MONGODB_URI with a readable message", async () => {
    const { getEnv } = await loadEnvWith({
      MONGODB_URI: "",
      NEXTAUTH_SECRET: "test-secret",
    });

    expect(() => getEnv()).toThrow(/MONGODB_URI/);
  });

  it("rejects a non-mongodb URI scheme", async () => {
    const { getEnv } = await loadEnvWith({
      MONGODB_URI: "http://not-a-database",
      NEXTAUTH_SECRET: "test-secret",
    });

    expect(() => getEnv()).toThrow(/mongodb:\/\//);
  });

  it("rejects a missing NEXTAUTH_SECRET", async () => {
    const { getEnv } = await loadEnvWith({
      MONGODB_URI: VALID_URI,
      NEXTAUTH_SECRET: "",
    });

    expect(() => getEnv()).toThrow(/NEXTAUTH_SECRET/);
  });

  it("rejects a malformed NEXTAUTH_URL", async () => {
    const { getEnv } = await loadEnvWith({
      MONGODB_URI: VALID_URI,
      NEXTAUTH_SECRET: "test-secret",
      NEXTAUTH_URL: "not-a-url",
    });

    expect(() => getEnv()).toThrow(/NEXTAUTH_URL/);
  });

  it("enforces a strong NEXTAUTH_SECRET in production", async () => {
    const { getEnv } = await loadEnvWith({
      MONGODB_URI: VALID_URI,
      NEXTAUTH_SECRET: "short",
      NODE_ENV: "production",
    });

    expect(() => getEnv()).toThrow(/at least 32 characters/);
  });

  it("tryGetEnv returns the error instead of throwing", async () => {
    const { tryGetEnv } = await loadEnvWith({ MONGODB_URI: "" });

    const result = tryGetEnv();
    expect(result.env).toBeNull();
    expect(result.error).toMatch(/MONGODB_URI/);
  });
});
