import type { NextRequest } from "next/server";

import { connectDB } from "@/lib/db";
import { NotFoundError } from "@/lib/errors/api-error";
import { withApiHandler } from "@/lib/errors/handler";
import { objectIdSchema } from "@/lib/validations/common";
import { toImageBytes } from "@/lib/utils/image-bytes";
import { ProductImage } from "@/models/ProductImage";

interface Ctx {
  params: Promise<{ id: string; imageId: string }>;
}

/**
 * GET /api/images/[id]/[imageId]
 *
 * Serves a product image binary straight from MongoDB. Images are immutable
 * (a replacement is a new document with a new id), so the response is cached
 * for a year. The binary is only fetched here — `data` is `select: false`
 * everywhere else.
 *
 * Lives outside `/api/products/` on purpose: App Router requires identical
 * param names for sibling dynamic segments, and the product routes are keyed
 * by slug.
 */
export const GET = withApiHandler(async (_req: NextRequest, ctx: Ctx) => {
  const { id, imageId } = await ctx.params;

  const productId = objectIdSchema.parse(id);
  const parsedImageId = objectIdSchema.parse(imageId);

  await connectDB();

  const image = await ProductImage.findOne({
    _id: parsedImageId,
    product: productId,
  })
    .select("+data")
    .lean();

  if (!image) throw new NotFoundError("Image");

  const body = toImageBytes(image.data);

  const headers = new Headers({
    "Content-Type": image.contentType,
    "Content-Length": String(body.byteLength),
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });

  // Defence-in-depth for SVG uploads (Phase 4): even if an SVG is stored,
  // it must not be able to execute script or load subresources when opened.
  if (image.contentType === "image/svg+xml") {
    headers.set(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
  }

  return new Response(body, { status: 200, headers });
});
