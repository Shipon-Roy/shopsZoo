import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { BadRequestError } from "@/lib/errors/api-error";
import { withApiHandler } from "@/lib/errors/handler";
import { created } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { IMAGE_UPLOAD } from "@/config/constants";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { addProductImage } from "@/services/product-admin.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/products/[id]/images — multipart image upload.
 *
 * Body: `file` (required) + optional `alt`. The bytes are validated
 * server-side (magic bytes, dimensions, size, per-product limit) — see
 * `src/lib/utils/image.ts`; neither the declared content type nor the
 * file extension is trusted.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("products", "update");
  const { id } = idParamSchema.parse(await ctx.params);

  const formData = await req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    throw new BadRequestError('Missing file field "file"');
  }

  // Reject oversized uploads before buffering the whole body into memory.
  if (file.size > IMAGE_UPLOAD.MAX_SIZE_BYTES) {
    const maxMb = IMAGE_UPLOAD.MAX_SIZE_BYTES / (1024 * 1024);
    throw new BadRequestError(`Image must be ${maxMb} MB or smaller`);
  }

  const altValue = formData.get("alt");
  const buffer = Buffer.from(await file.arrayBuffer());

  const image = await addProductImage(
    id,
    {
      buffer,
      fileName: file.name,
      mimeType: file.type,
      alt: typeof altValue === "string" ? altValue : null,
    },
    actor,
    getRequestMeta(req),
  );

  return created(image);
});
