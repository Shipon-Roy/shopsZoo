import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { idParamSchema, updateBrandSchema } from "@/lib/validations/admin.schema";
import { deleteBrand, updateBrand } from "@/services/brands.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** PATCH /api/admin/brands/[id] — update name/slug/status. */
export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("brands", "update");
  const { id } = idParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = updateBrandSchema.parse(body);

  const brand = await updateBrand(id, input, actor, getRequestMeta(req));

  return ok(brand);
});

/**
 * DELETE /api/admin/brands/[id] — hard delete.
 * Answer 409 while products still reference the brand (see service).
 */
export const DELETE = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("brands", "delete");
  const { id } = idParamSchema.parse(await ctx.params);

  const result = await deleteBrand(id, actor, getRequestMeta(req));

  return ok(result);
});
