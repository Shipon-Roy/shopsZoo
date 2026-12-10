import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  imageParamSchema,
  updateImageSchema,
} from "@/lib/validations/admin.schema";
import {
  removeProductImage,
  updateProductImage,
} from "@/services/product-admin.service";

interface Ctx {
  params: Promise<{ id: string; imageId: string }>;
}

/** PATCH /api/admin/products/[id]/images/[imageId] — alt text / ordering. */
export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("products", "update");
  const { id, imageId } = imageParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = updateImageSchema.parse(body);

  const image = await updateProductImage(id, imageId, input, actor, getRequestMeta(req));

  return ok(image);
});

/** DELETE /api/admin/products/[id]/images/[imageId] — remove one image. */
export const DELETE = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("products", "update");
  const { id, imageId } = imageParamSchema.parse(await ctx.params);

  const result = await removeProductImage(id, imageId, actor, getRequestMeta(req));

  return ok(result);
});
