import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  updateCustomerSchema,
} from "@/lib/validations/customer.schema";
import {
  getCustomerDetail,
  updateCustomer,
} from "@/services/customers.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/admin/customers/[id] — one customer with lifetime stats
 * (orders, spend, wishlist) and their latest orders. Requires
 * `customers:view`; a staff id answers 404 (this endpoint only ever
 * describes customers).
 *
 * PATCH /api/admin/customers/[id] — profile edit (name / phone).
 * Requires `customers:update`; the email and password are never
 * writable here. Answers 400 when no field is provided.
 */
export const GET = withApiHandler(async (_req: NextRequest, ctx: Ctx) => {
  await requirePermission("customers", "view");
  const { id } = idParamSchema.parse(await ctx.params);

  return ok({ customer: await getCustomerDetail(id) });
});

export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("customers", "update");
  const { id } = idParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = updateCustomerSchema.parse(body);

  return ok({ customer: await updateCustomer(id, input, actor, getRequestMeta(req)) });
});
