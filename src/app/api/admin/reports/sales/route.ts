import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { salesReportQuerySchema } from "@/lib/validations/reports.schema";
import { getSalesReport } from "@/services/reports.service";

/**
 * GET /api/admin/reports/sales — the weekly/monthly/yearly sales
 * time-series (Phase 15 — §13).
 *
 * Delegable: a moderator holding `analytics:view` may read it (the
 * same key as the Phase 8 analytics report — no new permission).
 * `?period=weekly|monthly|yearly` picks the bucket granularity and
 * `?from=YYYY-MM-DD&to=YYYY-MM-DD` override the window (strict — a
 * malformed value or a span over 10 years answers 400). Every bucket
 * is computed live from `orders.placedAt` and zero-filled.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("analytics", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = salesReportQuerySchema.parse(params);

  return ok({ report: await getSalesReport(query) });
});
