import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { setCustomerBlockSchema } from "@/lib/validations/customer.schema";
import { setCustomerBlocked } from "@/services/customers.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/customers/[id]/block — block or unblock a customer.
 *
 * Requires `customers:block` (deliberately separate from
 * `customers:update`: freezing an account is a stronger power than
 * editing a phone number). The body is `{ isBlocked, reason? }`; a
 * no-op answers 400. Blocking takes effect immediately — the auth
 * guards re-read `isBlocked` on every request.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("customers", "block");
  const { id } = idParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = setCustomerBlockSchema.parse(body);

  return ok({ customer: await setCustomerBlocked(id, input, actor, getRequestMeta(req)) });
});
