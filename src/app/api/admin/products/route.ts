import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { created, okWithMeta } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  createProductSchema,
  listAdminProductsQuerySchema,
} from "@/lib/validations/admin.schema";
import { createProduct, listProductsAdmin } from "@/services/product-admin.service";

/**
 * GET /api/admin/products — every product (all statuses) for the dashboard.
 * Delegable: a moderator holding `products:view` may read this list.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("products", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listAdminProductsQuerySchema.parse(params);

  const { items, meta } = await listProductsAdmin(query);

  return okWithMeta(items, meta);
});

/**
 * POST /api/admin/products — create a product.
 *
 * `products:create` covers the write; creating something other than a draft
 * also requires `products:publish`, so publishing is never implied by the
 * plain create permission.
 */
export const POST = withApiHandler(async (req: NextRequest) => {
  const actor = await requirePermission("products", "create");

  const body: unknown = await req.json();
  const input = createProductSchema.parse(body);

  if (input.status !== "draft") {
    await requirePermission("products", "publish");
  }

  const product = await createProduct(input, actor, getRequestMeta(req));

  return created(product);
});
