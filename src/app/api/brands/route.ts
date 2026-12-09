import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { listBrands } from "@/services/catalog.service";

/**
 * GET /api/brands
 *
 * Active brands alphabetically, with published-product counts.
 */
export const GET = withApiHandler(async () => {
  const brands = await listBrands({ withCounts: true });

  return ok({ brands });
});
