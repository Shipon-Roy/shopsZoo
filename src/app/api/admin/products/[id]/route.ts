import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { NotFoundError } from "@/lib/errors/api-error";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { idParamSchema, updateProductSchema } from "@/lib/validations/admin.schema";
import {
  deleteProduct,
  getProductAdmin,
  updateProduct,
} from "@/services/product-admin.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/admin/products/[id] — the full admin detail (images, tags,
 * schedule, approval state). Requires `products:view`; unknown or
 * malformed ids answer 404.
 */
export const GET = withApiHandler(async (_req: NextRequest, ctx: Ctx) => {
  await requirePermission("products", "view");
  const { id } = idParamSchema.parse(await ctx.params);

  const product = await getProductAdmin(id);
  if (!product) throw new NotFoundError("Product");

  return ok(product);
});

/** PATCH /api/admin/products/[id] — update product fields (not status). */
export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("products", "update");
  const { id } = idParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = updateProductSchema.parse(body);

  const product = await updateProduct(id, input, actor, getRequestMeta(req));

  return ok(product);
});

/** DELETE /api/admin/products/[id] — hard delete, images cascade. */
export const DELETE = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("products", "delete");
  const { id } = idParamSchema.parse(await ctx.params);

  const result = await deleteProduct(id, actor, getRequestMeta(req));

  return ok(result);
});
