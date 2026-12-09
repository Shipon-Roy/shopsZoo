import type { NextRequest } from "next/server";

import { fail } from "@/lib/utils/api-response";
import { normalizeError } from "./api-error";

type RouteHandler<Ctx = unknown> = (req: NextRequest, ctx: Ctx) => Promise<Response>;

/**
 * Wraps a route handler with centralized error handling.
 *
 * Usage in a route file:
 *
 * ```ts
 * export const GET = withApiHandler(async (req) => {
 *   // throw NotFoundError, BadRequestError, ZodError, or anything else
 *   return ok(data);
 * });
 * ```
 *
 * Guarantees: every handler returns the standard envelope, unexpected errors
 * are logged server-side without leaking details, and thrown `ApiError`s map
 * to their HTTP status.
 */
export function withApiHandler<Ctx = unknown>(handler: RouteHandler<Ctx>): RouteHandler<Ctx> {
  return async (req, ctx) => {
    // Accessing `req.url` is a documented request-time API: it terminates any
    // build-time prerender attempt for this route, so API handlers always run
    // against a live request (and we reuse the parsed path for error logging).
    const path = new URL(req.url).pathname;

    try {
      return await handler(req, ctx);
    } catch (err) {
      const normalized = normalizeError(err);

      if (!normalized.expected) {
        // Log full context server-side; clients only see the generic message.
        console.error(
          `[api] Unhandled error in ${req.method} ${path}:`,
          err instanceof Error ? `${err.name}: ${err.message}\n${err.stack ?? ""}` : err,
        );
      }

      return fail(normalized.status, normalized.body);
    }
  };
}
