import type { NextRequest } from "next/server";
import { z } from "zod";

import { connectDB } from "@/lib/db";
import { NotFoundError } from "@/lib/errors/api-error";
import { withApiHandler } from "@/lib/errors/handler";
import { objectIdSchema } from "@/lib/validations/common";
import { toImageBytes } from "@/lib/utils/image-bytes";
import { getTaxonomyImage } from "@/services/taxonomy-images.service";

const kindSchema = z.enum(["category", "brand"]);

interface Ctx {
  params: Promise<{ kind: string; id: string }>;
}

/**
 * GET /api/taxonomy-images/[kind]/[id]
 *
 * Serves a category cover image or a brand logo straight from MongoDB.
 * The row is keyed by `{kind, owner}` and a replacement gets a new id,
 * so the bytes are immutable and cached for a year — exactly like the
 * product image route. The binary is only fetched here: `data` is
 * `select: false` everywhere else.
 */
export const GET = withApiHandler(async (_req: NextRequest, ctx: Ctx) => {
  const { kind: rawKind, id } = await ctx.params;

  const kind = kindSchema.parse(rawKind);
  const imageId = objectIdSchema.parse(id);

  await connectDB();

  const image = await getTaxonomyImage(kind, imageId);
  if (!image) throw new NotFoundError("Image");

  const body = toImageBytes(image.data);

  const headers = new Headers({
    "Content-Type": image.contentType,
    "Content-Length": String(body.byteLength),
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });

  // Defence-in-depth for SVG uploads: even if an SVG is stored, it must
  // not be able to execute script or load subresources when opened.
  if (image.contentType === "image/svg+xml") {
    headers.set(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
  }

  return new Response(body, { status: 200, headers });
});
