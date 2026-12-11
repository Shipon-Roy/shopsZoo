import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { versionParamSchema } from "@/lib/validations/product-version.schema";
import { getProductVersion } from "@/services/product-versions.service";

interface Ctx {
  params: Promise<{ id: string; versionId: string }>;
}

/**
 * GET /api/admin/products/[id]/versions/[versionId] — one snapshot.
 *
 * A version belonging to a *different* product answers 404, never another
 * product's data. Requires `products:view`.
 */
export const GET = withApiHandler(async (_req: NextRequest, ctx: Ctx) => {
  await requirePermission("products", "view");
  const { id, versionId } = versionParamSchema.parse(await ctx.params);

  const version = await getProductVersion(id, versionId);

  return ok(version);
});
