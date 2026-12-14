import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { objectIdSchema } from "@/lib/validations/common";
import { updateReviewSchema } from "@/lib/validations/review.schema";
import { updateReview } from "@/services/reviews.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * PATCH /api/account/reviews/[id] — edit your own review (Phase 14).
 *
 * Scoped to the session's account: an id belonging to somebody else
 * answers 404 (it is not *this* user's review). A rejected review is
 * a final moderation decision — 409, the stored row is untouched.
 * Editing an approved review sends it back to `pending` (the public
 * list and the product rollup follow), and staff get a
 * `review_pending` notification.
 */
export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requireAuth();
  const id = objectIdSchema.parse((await ctx.params).id);

  const body: unknown = await req.json();
  const input = updateReviewSchema.parse(body);

  const review = await updateReview(actor.id, id, input);

  return ok({ review });
});
