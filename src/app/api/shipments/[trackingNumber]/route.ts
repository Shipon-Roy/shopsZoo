import type { NextRequest } from "next/server";

import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { trackingParamSchema } from "@/lib/validations/shipment.schema";
import { getPublicTracking } from "@/services/shipments.service";

interface Ctx {
  params: Promise<{ trackingNumber: string }>;
}

/**
 * GET /api/shipments/[trackingNumber] — public delivery tracking
 * (Phase 16 — §7).
 *
 * Intentionally unauthenticated: the tracking number itself is the
 * credential, exactly like a courier's own tracking page. The response
 * is the minimal public view (`PublicTrackingView`): courier, status,
 * timeline timestamps and the bookend dates — never the order, the
 * shipment id, staff names or internal notes. An unknown number
 * answers 404 with the standard envelope; malformed input (too long,
 * control characters) is rejected by the schema with 400 before any
 * database work.
 */
export const GET = withApiHandler(async (_req: NextRequest, ctx: Ctx) => {
  const raw = (await ctx.params).trackingNumber;
  const { trackingNumber } = trackingParamSchema.parse({ trackingNumber: raw });

  return ok(await getPublicTracking(trackingNumber));
});
