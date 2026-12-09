import type { NextRequest } from "next/server";

import { withApiHandler } from "@/lib/errors/handler";
import { registerSchema } from "@/lib/validations/auth.schema";
import { RATE_LIMITS, rateLimit } from "@/lib/utils/rate-limit";
import { created, fail } from "@/lib/utils/api-response";
import { registerCustomer } from "@/services/auth.service";

/**
 * POST /api/auth/register
 *
 * Public self-registration for customers. Creates the account and returns the
 * safe user shape — the client then signs in through Auth.js.
 */
export const POST = withApiHandler(async (req: NextRequest) => {
  const limit = rateLimit(req, RATE_LIMITS.register, "register");
  if (!limit.allowed) {
    return fail(
      429,
      {
        code: "RATE_LIMITED",
        message: `Too many attempts. Please try again in ${limit.retryAfterSeconds} seconds.`,
      },
      { headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const body: unknown = await req.json();
  const input = registerSchema.parse(body);

  const user = await registerCustomer(input);

  return created({ user }, { headers: { "Location": `/api/users/${user.id}` } });
});
