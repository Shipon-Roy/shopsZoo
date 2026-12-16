import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { voidSettlementSchema } from "@/lib/validations/settlement.schema";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { voidSettlement } from "@/services/settlements.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/settlements/[id]/void — write off an outstanding
 * settlement (Phase 16 — §7): `open|collected → void`, with a
 * required `reason` that lands in the row's history.
 *
 * Requires `courier:manage_delivery` (delegable). Terminal rows
 * (`remitted`, `void`) answer 400 with `details.allowed`; a lost
 * race 409. Cancelled/returned orders void automatically — this
 * endpoint covers the manual cases.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("courier", "manage_delivery");
  const { id } = idParamSchema.parse((await ctx.params).id);

  const body: unknown = await req.json();
  const input = voidSettlementSchema.parse(body);

  return ok(await voidSettlement(id, input, actor, getRequestMeta(req)));
});
