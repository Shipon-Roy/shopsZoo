import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { deleteReview, getReviewAdmin } from "@/services/reviews-admin.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/admin/reviews/[id] — one review, full detail (requires
 * `reviews:view`).
 *
 * DELETE /api/admin/reviews/[id] — remove a review entirely (requires
 * `reviews:delete`); the product rating rollup is rebuilt afterwards.
 * Deletion is the stronger capability: unlike approve/reject it cannot
 * be undone, so it carries its own permission.
 */
export const GET = withApiHandler(async (_req: NextRequest, ctx: Ctx) => {
  await requirePermission("reviews", "view");
  const { id } = idParamSchema.parse(await ctx.params);

  return ok(await getReviewAdmin(id));
});

export const DELETE = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("reviews", "delete");
  const { id } = idParamSchema.parse(await ctx.params);

  return ok(await deleteReview(id, actor, getRequestMeta(req)));
});
