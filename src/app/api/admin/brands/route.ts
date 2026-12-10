import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { created, okWithMeta } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  createBrandSchema,
  listTaxonomyQuerySchema,
} from "@/lib/validations/admin.schema";
import { createBrand, listBrandsAdmin } from "@/services/brands.service";

/**
 * GET /api/admin/brands — every brand (incl. inactive) with counts.
 * Delegable: a moderator holding `brands:view` may read this list.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("brands", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listTaxonomyQuerySchema.parse(params);

  const { items, meta } = await listBrandsAdmin(query);

  return okWithMeta(items, meta);
});

/** POST /api/admin/brands — create a brand. */
export const POST = withApiHandler(async (req: NextRequest) => {
  const actor = await requirePermission("brands", "create");

  const body: unknown = await req.json();
  const input = createBrandSchema.parse(body);

  const brand = await createBrand(input, actor, getRequestMeta(req));

  return created(brand);
});
