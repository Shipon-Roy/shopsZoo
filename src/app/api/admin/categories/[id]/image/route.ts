import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { BadRequestError, NotFoundError } from "@/lib/errors/api-error";
import { withApiHandler } from "@/lib/errors/handler";
import { created, ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { IMAGE_UPLOAD } from "@/config/constants";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { Category } from "@/models/Category";
import { deleteTaxonomyImage, setTaxonomyImage } from "@/services/taxonomy-images.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** Loads the category's name (for the activity log) or 404s. */
async function requireCategory(id: string): Promise<string> {
  const doc = await Category.findById(id).select("name").lean();
  if (!doc) throw new NotFoundError("Category");
  return doc.name;
}

/**
 * POST /api/admin/categories/[id]/image — upload or replace the cover.
 *
 * Multipart body: `file` (required) + optional `alt`. The bytes are
 * validated server-side (magic bytes, dimensions, size) — neither the
 * declared content type nor the extension is trusted. A second upload
 * replaces the first: a category has exactly one cover.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("categories", "update");
  const { id } = idParamSchema.parse(await ctx.params);
  const name = await requireCategory(id);

  const formData = await req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    throw new BadRequestError('Missing file field "file"');
  }
  if (file.size > IMAGE_UPLOAD.MAX_SIZE_BYTES) {
    const maxMb = IMAGE_UPLOAD.MAX_SIZE_BYTES / (1024 * 1024);
    throw new BadRequestError(`Image must be ${maxMb} MB or smaller`);
  }

  const altValue = formData.get("alt");
  const buffer = Buffer.from(await file.arrayBuffer());

  const image = await setTaxonomyImage(
    "category",
    id,
    name,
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

/** DELETE /api/admin/categories/[id]/image — remove the cover. */
export const DELETE = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("categories", "update");
  const { id } = idParamSchema.parse(await ctx.params);
  const name = await requireCategory(id);

  await deleteTaxonomyImage("category", id, name, actor, getRequestMeta(req));

  return ok({ deleted: true });
});
