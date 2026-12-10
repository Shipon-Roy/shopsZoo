import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { ok } from "@/lib/utils/api-response";
import { getOrderAdmin } from "@/services/orders-admin.service";

/**
 * GET /api/admin/orders/[id] — one order, full detail.
 *
 * Requires `orders:view`.
 */
export const GET = withApiHandler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  await requirePermission("orders", "view");
  const { id } = idParamSchema.parse(await ctx.params);

  return ok(await getOrderAdmin(id));
});
