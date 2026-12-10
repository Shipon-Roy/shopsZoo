import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { created, okWithMeta } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  createCategorySchema,
  listTaxonomyQuerySchema,
} from "@/lib/validations/admin.schema";
import { createCategory, listCategoriesAdmin } from "@/services/categories.service";

/**
 * GET /api/admin/categories — every category (incl. inactive) with counts.
 * Delegable: a moderator holding `categories:view` may read this list.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("categories", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listTaxonomyQuerySchema.parse(params);

  const { items, meta } = await listCategoriesAdmin(query);

  return okWithMeta(items, meta);
});

/** POST /api/admin/categories — create a category. */
export const POST = withApiHandler(async (req: NextRequest) => {
  const actor = await requirePermission("categories", "create");

  const body: unknown = await req.json();
  const input = createCategorySchema.parse(body);

  const category = await createCategory(input, actor, getRequestMeta(req));

  return created(category);
});
