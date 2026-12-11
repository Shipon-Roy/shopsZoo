import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { idParamSchema, approvalActionSchema } from "@/lib/validations/admin.schema";
import { setProductApproval } from "@/services/product-admin.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/products/[id]/approval — the approval workflow (S3).
 *
 * `submit` (rejected → pending) needs `products:update` — it is the
 * creator asking for another look. `approve` / `reject` (pending →
 * approved / rejected) need the separate `products:approve`; a rejection
 * requires a note explaining why. Transitions out of the wrong state
 * answer 400, unknown products 404.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const { id } = idParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = approvalActionSchema.parse(body);

  const actor = await requirePermission(
    "products",
    input.action === "submit" ? "update" : "approve",
  );

  const result = await setProductApproval(
    id,
    input.action,
    input.note,
    actor,
    getRequestMeta(req),
  );

  return ok(result);
});
