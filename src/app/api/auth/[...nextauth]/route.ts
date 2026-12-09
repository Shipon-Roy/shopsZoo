import NextAuth from "next-auth";
import type { NextRequest } from "next/server";

import { authOptions } from "@/lib/auth/auth-options";
import { fail } from "@/lib/utils/api-response";
import { RATE_LIMITS, rateLimit } from "@/lib/utils/rate-limit";

/**
 * Auth.js catch-all route: sign-in, sign-out, session, CSRF, callbacks.
 *
 * `GET`  → session reads, CSRF token, providers, sign-out.
 * `POST` → credential sign-in. The credentials callback is rate limited per
 *          IP to slow credential-stuffing; every other path passes through.
 */
const handler = NextAuth(authOptions);

interface AuthRouteContext {
  params: Promise<{ nextauth: string[] }>;
}

export async function GET(req: NextRequest, ctx: AuthRouteContext) {
  return handler(req, ctx);
}

export async function POST(req: NextRequest, ctx: AuthRouteContext) {
  const path = req.nextUrl.pathname;

  if (path.includes("/callback/credentials") || path.includes("/signin/credentials")) {
    const limit = rateLimit(req, RATE_LIMITS.login, "login");
    if (!limit.allowed) {
      return fail(
        429,
        {
          code: "RATE_LIMITED",
          message: `Too many sign-in attempts. Please try again in ${limit.retryAfterSeconds} seconds.`,
        },
        { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
  }

  return handler(req, ctx);
}
