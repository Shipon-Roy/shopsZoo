import { NextRequest } from "next/server";

/**
 * In-memory fixed-window rate limiter.
 *
 * Redis is explicitly excluded from this project, so this deliberately
 * simple per-instance limiter protects the sensitive auth endpoints from
 * brute-force and credential-stuffing attempts.
 *
 * Limitation (documented): state is per server process. In a multi-instance
 * deployment each instance counts separately — acceptable for the single-
 * instance target of this build, and a no-dependency improvement over none.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/** Safety valve so a long-running process cannot grow unbounded. */
const MAX_BUCKETS = 10_000;

export interface RateLimitRule {
  /** Maximum requests allowed inside the window. */
  limit: number;
  /** Window length in seconds. */
  windowSeconds: number;
}

export const RATE_LIMITS = {
  /** Registration: generous enough for real users, tight for bots. */
  register: { limit: 10, windowSeconds: 60 },
  /** Sign-in attempts per IP+email. */
  login: { limit: 20, windowSeconds: 60 },
} as const satisfies Record<string, RateLimitRule>;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/** Core logic — pure and exported for unit tests. */
export function consume(
  key: string,
  rule: RateLimitRule,
  now: number = Date.now(),
): RateLimitResult {
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) buckets.clear();

    buckets.set(key, { count: 1, resetAt: now + rule.windowSeconds * 1000 });
    return { allowed: true, remaining: rule.limit - 1, retryAfterSeconds: 0 };
  }

  if (existing.count >= rule.limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: rule.limit - existing.count,
    retryAfterSeconds: 0,
  };
}

/** Extracts the client IP from a request, falling back to a shared bucket. */
export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();

  return req.headers.get("x-real-ip") ?? "unknown";
}

/** Applies a named rule to the request. */
export function rateLimit(
  req: NextRequest,
  rule: RateLimitRule,
  scope: string,
): RateLimitResult {
  const ip = getClientIp(req);
  return consume(`${scope}:${ip}`, rule);
}
