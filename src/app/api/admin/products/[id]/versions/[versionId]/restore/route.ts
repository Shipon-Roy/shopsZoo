import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { versionParamSchema } from "@/lib/validations/product-version.schema";
import { restoreProductVersion } from "@/services/product-versions.service";

interface Ctx {
  params: Promise<{ id: string; versionId: string }>;
}

/**
 * POST /api/admin/products/[id]/versions/[versionId]/restore — re-applies
 * a historical snapshot to the live product.
 *
 * Restore appends a new `restored` version row (history is never
 * rewritten) and writes an activity-log entry. Requires
 * `products:update` — deliberately *not* `products:publish`: restoring a
 * draft snapshot must not imply the ability to make products visible.
 * Takes no body; a slug taken by another product answers 409.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("products", "update");
  const { id, versionId } = versionParamSchema.parse(await ctx.params);

  const result = await restoreProductVersion(id, versionId, actor, getRequestMeta(req));

  return ok(result);
});
