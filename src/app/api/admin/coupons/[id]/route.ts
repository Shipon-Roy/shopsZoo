import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  couponIdParamSchema,
  updateCouponSchema,
} from "@/lib/validations/coupon.schema";
import {
  deleteCoupon,
  getCouponAdmin,
  updateCoupon,
} from "@/services/coupons.service";
import { NotFoundError } from "@/lib/errors/api-error";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** GET /api/admin/coupons/[id] — one coupon for the edit form. */
export const GET = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  await requirePermission("coupons", "view");
  const { id } = couponIdParamSchema.parse(await ctx.params);

  const coupon = await getCouponAdmin(id);
  if (!coupon) throw new NotFoundError("Coupon not found");

  return ok(coupon);
});

/** PATCH /api/admin/coupons/[id] — update rules/status (never usage). */
export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("coupons", "update");
  const { id } = couponIdParamSchema.parse(await ctx.params);

  const body: unknown = await req.json();
  const input = updateCouponSchema.parse(body);

  const coupon = await updateCoupon(id, input, actor, getRequestMeta(req));

  return ok(coupon);
});

/**
 * DELETE /api/admin/coupons/[id] — hard delete.
 *
 * Safe with order history: orders keep their own snapshot of the code
 * and the amount honoured (see `OrderCouponSnapshot`).
 */
export const DELETE = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requirePermission("coupons", "delete");
  const { id } = couponIdParamSchema.parse(await ctx.params);

  const result = await deleteCoupon(id, actor, getRequestMeta(req));

  return ok(result);
});
