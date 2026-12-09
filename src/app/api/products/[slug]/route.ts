import type { NextRequest } from "next/server";

import { withApiHandler } from "@/lib/errors/handler";
import { NotFoundError } from "@/lib/errors/api-error";
import { ok } from "@/lib/utils/api-response";
import { slugParamSchema } from "@/lib/validations/catalog.schema";
import { getProductBySlug } from "@/services/products.service";

interface Ctx {
  params: Promise<{ slug: string }>;
}

/** GET /api/products/[slug] — public product detail (published only). */
export const GET = withApiHandler(async (_req: NextRequest, ctx: Ctx) => {
  const { slug } = await ctx.params;
  const { slug: validSlug } = slugParamSchema.parse({ slug });

  const product = await getProductBySlug(validSlug);
  if (!product) throw new NotFoundError("Product");

  return ok({ product });
});
