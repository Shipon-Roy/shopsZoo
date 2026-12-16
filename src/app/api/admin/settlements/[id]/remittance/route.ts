import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { remittanceSchema } from "@/lib/validations/settlement.schema";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { markRemitted } from "@/services/settlements.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/settlements/[id]/remittance — confirm the courier
 * paid out the cash it collected (Phase 16 — §7).
 *
 * Requires `courier:manage_delivery` (delegable). Moves the row
 * `collected → remitted` through the settlement state machine; the
 * body's `reference` (bank transfer id, cash-memo number, …) is
 * **required** because no callback can ever prove a payout — the
 * operator's reference is the audit trail. A non-`collected` row
 * answers 400 with `details.allowed`, a lost race 409.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("courier", "manage_delivery");
  const { id } = idParamSchema.parse((await ctx.params).id);

  const body: unknown = await req.json();
  const input = remittanceSchema.parse(body);

  return ok(await markRemitted(id, input, actor, getRequestMeta(req)));
});
