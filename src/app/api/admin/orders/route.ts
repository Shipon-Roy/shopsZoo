import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { listOrdersQuerySchema } from "@/lib/validations/order.schema";
import { listOrdersAdmin } from "@/services/orders-admin.service";

/**
 * GET /api/admin/orders — every order for the dashboard.
 *
 * Delegable: a moderator holding `orders:view` may read this list.
 * Supports `q` (order number / customer name / account email),
 * `status`, `page`, `limit`. Invalid params answer 400.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("orders", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listOrdersQuerySchema.parse(params);

  const { items, meta } = await listOrdersAdmin(query);

  return okWithMeta(items, meta);
});
