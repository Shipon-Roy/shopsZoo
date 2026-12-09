import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { listCategories } from "@/services/catalog.service";

/**
 * GET /api/categories
 *
 * Active categories in display order, with published-product counts.
 */
export const GET = withApiHandler(async () => {
  const categories = await listCategories({ withCounts: true });

  return ok({ categories });
});
