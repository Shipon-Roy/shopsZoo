import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { idParamSchema, setProductStatusSchema } from "@/lib/validations/admin.schema";
import { setProductStatus } from "@/services/product-admin.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/products/[id]/status — draft / published / archived.
 *
 * Requires `products:publish` (not merely `update`): making a product
 * visible to customers is a distinct capability in the permission catalog.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("products", "publish");
  const { id } = idParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = setProductStatusSchema.parse(body);

  const product = await setProductStatus(id, input.status, actor, getRequestMeta(req));

  return ok(product);
});
