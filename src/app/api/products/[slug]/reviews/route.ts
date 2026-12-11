import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { NotFoundError } from "@/lib/errors/api-error";
import { withApiHandler } from "@/lib/errors/handler";
import { created, okWithMeta } from "@/lib/utils/api-response";
import { slugParamSchema } from "@/lib/validations/catalog.schema";
import { createReviewSchema, listReviewsQuerySchema } from "@/lib/validations/review.schema";
import { getProductBySlug } from "@/services/products.service";
import { createReview, listProductReviews } from "@/services/reviews.service";

interface Ctx {
  params: Promise<{ slug: string }>;
}

/**
 * `GET /api/products/[slug]/reviews` — the public review list
 * (approved only, reviewer display names, paginated).
 * `POST /api/products/[slug]/reviews` — write one; the service enforces
 * the delivered-purchase rule (403) and one-review-per-product (409).
 * Review identity and status are never taken from the body.
 */

export const GET = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const { slug } = await ctx.params;
  const { slug: validSlug } = slugParamSchema.parse({ slug });

  const product = await getProductBySlug(validSlug);
  if (!product) throw new NotFoundError("Product");

  const query = listReviewsQuerySchema.parse(
    Object.fromEntries(req.nextUrl.searchParams.entries()),
  );
  const { items, meta } = await listProductReviews(product.id, query);

  return okWithMeta(items, meta);
});

export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const user = await requireAuth();

  const { slug } = await ctx.params;
  const { slug: validSlug } = slugParamSchema.parse({ slug });

  const product = await getProductBySlug(validSlug);
  if (!product) throw new NotFoundError("Product");

  const input = createReviewSchema.parse(await req.json());
  return created(await createReview(user.id, product.id, input));
});
