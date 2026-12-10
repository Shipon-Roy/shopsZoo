import type { NextRequest } from "next/server";

import { clearGuestCookie, readGuestCookie } from "@/lib/cart/cookie";
import { withApiHandler } from "@/lib/errors/handler";
import { objectIdSchema } from "@/lib/validations/common";
import { ok } from "@/lib/utils/api-response";
import { updateCartItemSchema } from "@/lib/validations/cart.schema";
import {
  removeItem,
  resolveCartContext,
  updateItem,
} from "@/services/cart.service";

/**
 * `PATCH /api/cart/[itemId]` — set an exact quantity for one line.
 * `DELETE /api/cart/[itemId]` — remove one line.
 *
 * Line ids are scoped to the caller's cart by the service, so a forged
 * id belonging to someone else answers 404 (never touches their cart).
 */

type Ctx = { params: Promise<{ itemId: string }> };

export const PATCH = withApiHandler<Ctx>(async (req: NextRequest, ctx) => {
  const { itemId } = await ctx.params;
  objectIdSchema.parse(itemId);

  const input = updateCartItemSchema.parse(await req.json());
  const context = await resolveCartContext({
    guestKey: readGuestCookie(req),
    mint: false,
  });
  const view = await updateItem(context, itemId, input.qty);

  const res = ok(view);
  if (context.merged) clearGuestCookie(res);
  return res;
});

export const DELETE = withApiHandler<Ctx>(async (req: NextRequest, ctx) => {
  const { itemId } = await ctx.params;
  objectIdSchema.parse(itemId);

  const context = await resolveCartContext({
    guestKey: readGuestCookie(req),
    mint: false,
  });
  const view = await removeItem(context, itemId);

  const res = ok(view);
  if (context.merged) clearGuestCookie(res);
  return res;
});
