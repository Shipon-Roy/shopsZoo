import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import {
  addressIdParamSchema,
  updateAddressSchema,
} from "@/lib/validations/account.schema";
import { deleteAddress, updateAddress } from "@/services/account.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * PATCH /api/account/addresses/[id] — patch one saved address.
 * DELETE /api/account/addresses/[id] — remove it (the default is
 *   promoted to the oldest remaining address).
 *
 * Scoped to the session's account: an id belonging to somebody else
 * answers 404 (it is not in *this* user's book).
 */
export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requireAuth();
  const { id } = addressIdParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = updateAddressSchema.parse(body);

  const addresses = await updateAddress(actor.id, id, input);

  return ok({ addresses });
});

export const DELETE = withApiHandler(async (_req: NextRequest, ctx: Ctx) => {
  const actor = await requireAuth();
  const { id } = addressIdParamSchema.parse(await ctx.params);

  const addresses = await deleteAddress(actor.id, id);

  return ok({ addresses });
});
