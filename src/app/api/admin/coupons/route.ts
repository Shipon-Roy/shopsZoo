import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { created, okWithMeta } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  createCouponSchema,
  listCouponsQuerySchema,
} from "@/lib/validations/coupon.schema";
import { createCoupon, listCouponsAdmin } from "@/services/coupons.service";

/**
 * GET /api/admin/coupons — every coupon (incl. disabled/expired) with
 * its lifecycle status and usage counters.
 * Delegable: a moderator holding `coupons:view` may read this list.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("coupons", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listCouponsQuerySchema.parse(params);

  const { items, meta } = await listCouponsAdmin(query);

  return okWithMeta(items, meta);
});

/** POST /api/admin/coupons — create a coupon (unique code). */
export const POST = withApiHandler(async (req: NextRequest) => {
  const actor = await requirePermission("coupons", "create");

  const body: unknown = await req.json();
  const input = createCouponSchema.parse(body);

  const coupon = await createCoupon(input, actor, getRequestMeta(req));

  return created(coupon);
});
