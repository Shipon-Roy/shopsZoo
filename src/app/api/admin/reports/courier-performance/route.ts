import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getCourierPerformance } from "@/services/reports.service";

/**
 * GET /api/admin/reports/courier-performance — per-courier booking
 * outcomes and delivery speed (Phase 15 — §13).
 *
 * Delegable: `analytics:view`. Computed from the `shipments`
 * collection — the collection that owns booking/delivery facts.
 */
export const GET = withApiHandler(async () => {
  await requirePermission("analytics", "view");

  return ok({ report: await getCourierPerformance() });
});
