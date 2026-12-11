import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { listAdminReviewsQuerySchema } from "@/lib/validations/review.schema";
import { listAdminReviews } from "@/services/reviews-admin.service";

/**
 * GET /api/admin/reviews — the moderation queue for the dashboard.
 *
 * Delegable: a moderator holding `reviews:view` may read this list.
 * Supports `q` (reviewer name/email, product name/slug, title/body),
 * `status`, `page`, `limit`. Invalid params answer 400.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("reviews", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listAdminReviewsQuerySchema.parse(params);

  const { items, meta } = await listAdminReviews(query);

  return okWithMeta(items, meta);
});
