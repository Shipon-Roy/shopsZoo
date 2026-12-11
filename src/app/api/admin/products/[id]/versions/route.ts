import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { listProductVersionsQuerySchema } from "@/lib/validations/product-version.schema";
import { listProductVersions } from "@/services/product-versions.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/admin/products/[id]/versions — the append-only version
 * history, newest first (v3, v2, v1) with honest pagination meta.
 *
 * Read-only by design: there is no DELETE and no PATCH here, history is
 * only ever appended by the write hooks in `product-admin.service.ts`.
 * Delegable: a moderator holding `products:view` may read it.
 */
export const GET = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  await requirePermission("products", "view");
  const { id } = idParamSchema.parse(await ctx.params);

  const query = listProductVersionsQuerySchema.parse(
    Object.fromEntries(req.nextUrl.searchParams.entries()),
  );

  const { items, meta } = await listProductVersions(id, query);

  return okWithMeta(items, meta);
});
