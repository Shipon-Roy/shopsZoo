import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { ForbiddenError } from "@/lib/errors/api-error";
import { withApiHandler } from "@/lib/errors/handler";
import { hasPermission } from "@/lib/permissions";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { setReviewStatusSchema } from "@/lib/validations/review.schema";
import { setReviewStatus } from "@/services/reviews-admin.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/reviews/[id]/status — moderate a review
 * (pending → approved | rejected, approved ⇄ rejected).
 *
 * Authentication runs first (401), then params and body are parsed
 * (400), then the exact permission is enforced (403) — the same
 * ordering as the other admin routes. The transition must additionally
 * be legal per the state machine (`src/lib/reviews/status.ts`); an
 * illegal jump or a no-op answers 400 with `details.allowed`.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requireAuth();

  const { id } = idParamSchema.parse(await ctx.params);
  const input = setReviewStatusSchema.parse(await req.json());

  if (!hasPermission(actor.role, actor.permissions, "reviews", "approve")) {
    throw new ForbiddenError("Missing permission: reviews:approve");
  }

  const review = await setReviewStatus(id, input, actor, getRequestMeta(req));

  return ok(review);
});
