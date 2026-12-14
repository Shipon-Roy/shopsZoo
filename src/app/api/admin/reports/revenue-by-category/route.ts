import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRevenueByCategory } from "@/services/reports.service";

/**
 * GET /api/admin/reports/revenue-by-category — revenue share per
 * category (Phase 15 — §13).
 *
 * Delegable: `analytics:view`. The join resolves each order item's
 * product → category at report time (see the service for the
 * documented trade-off on deleted products).
 */
export const GET = withApiHandler(async () => {
  await requirePermission("analytics", "view");

  return ok({ report: await getRevenueByCategory() });
});
