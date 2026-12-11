import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { analyticsQuerySchema } from "@/lib/validations/analytics.schema";
import { getAnalyticsReport } from "@/services/analytics.service";

/**
 * GET /api/admin/analytics — the live dashboard report.
 *
 * Delegable: a moderator holding `analytics:view` may read it.
 * `?days=7|30|90` selects the window (strict — anything else answers
 * 400). The response is computed from the collections on every call;
 * there is no stored or sampled metric anywhere in this pipeline.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("analytics", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = analyticsQuerySchema.parse(params);

  return ok({ report: await getAnalyticsReport(query) });
});
