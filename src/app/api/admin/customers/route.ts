import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { listCustomersQuerySchema } from "@/lib/validations/customer.schema";
import { listCustomers } from "@/services/customers.service";

/**
 * GET /api/admin/customers — the customer account list for the
 * dashboard.
 *
 * Delegable: a moderator holding `customers:view` may read this list.
 * Always scoped to the `customer` role — staff accounts live behind
 * `/api/moderators`. Supports `q` (name / email / phone), `status`,
 * `page`, `limit`. Invalid params answer 400.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("customers", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listCustomersQuerySchema.parse(params);

  const { items, meta } = await listCustomers(query);

  return okWithMeta(items, meta);
});
