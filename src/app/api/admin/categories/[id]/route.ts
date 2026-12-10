import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  idParamSchema,
  updateCategorySchema,
} from "@/lib/validations/admin.schema";
import {
  deleteCategory,
  updateCategory,
} from "@/services/categories.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** PATCH /api/admin/categories/[id] — update name/slug/status/order. */
export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("categories", "update");
  const { id } = idParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = updateCategorySchema.parse(body);

  const category = await updateCategory(id, input, actor, getRequestMeta(req));

  return ok(category);
});

/**
 * DELETE /api/admin/categories/[id] — hard delete.
 * Answer 409 while products still reference the category (see service).
 */
export const DELETE = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("categories", "delete");
  const { id } = idParamSchema.parse(await ctx.params);

  const result = await deleteCategory(id, actor, getRequestMeta(req));

  return ok(result);
});
