import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getCodSettlementReport } from "@/services/reports.service";

/**
 * GET /api/admin/reports/cod-settlement — cash-on-delivery exposure
 * by order status (Phase 15 — §13).
 *
 * Delegable: `analytics:view`. This is a classification over real
 * order totals (collectible / awaiting remittance / no settlement) —
 * the actual settlement records arrive with the real courier provider
 * in Phase 16 and will reconcile against these numbers.
 */
export const GET = withApiHandler(async () => {
  await requirePermission("analytics", "view");

  return ok({ report: await getCodSettlementReport() });
});
