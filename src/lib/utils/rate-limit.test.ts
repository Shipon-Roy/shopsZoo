import { describe, expect, it } from "vitest";

import { consume, RATE_LIMITS, type RateLimitRule } from "./rate-limit";

describe("rate limiter", () => {
  const rule: RateLimitRule = { limit: 3, windowSeconds: 60 };

  it("allows requests under the limit", () => {
    const now = 1_000_000;
    expect(consume("k1", rule, now).allowed).toBe(true);
    expect(consume("k1", rule, now).allowed).toBe(true);
    expect(consume("k1", rule, now).allowed).toBe(true);
  });

  it("blocks the request that exceeds the limit", () => {
    const now = 2_000_000;
    consume("k2", rule, now);
    consume("k2", rule, now);
    consume("k2", rule, now);

    const blocked = consume("k2", rule, now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("keeps keys independent", () => {
    const now = 3_000_000;
    consume("a", rule, now);
    consume("a", rule, now);
    consume("a", rule, now);

    expect(consume("a", rule, now).allowed).toBe(false);
    expect(consume("b", rule, now).allowed).toBe(true);
  });

  it("resets the window once it expires", () => {
    const now = 4_000_000;
    consume("k3", rule, now);
    consume("k3", rule, now);
    consume("k3", rule, now);
    expect(consume("k3", rule, now).allowed).toBe(false);

    const later = now + 61_000;
    expect(consume("k3", rule, later).allowed).toBe(true);
  });

  it("tracks remaining requests", () => {
    const now = 5_000_000;
    expect(consume("k4", rule, now).remaining).toBe(2);
    expect(consume("k4", rule, now).remaining).toBe(1);
    expect(consume("k4", rule, now).remaining).toBe(0);
  });

  it("defines sane production limits", () => {
    expect(RATE_LIMITS.register.limit).toBeGreaterThan(0);
    expect(RATE_LIMITS.register.windowSeconds).toBeGreaterThan(0);
    expect(RATE_LIMITS.login.limit).toBeGreaterThanOrEqual(RATE_LIMITS.register.limit);
  });
});
