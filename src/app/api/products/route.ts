import type { NextRequest } from "next/server";

import { BadRequestError } from "@/lib/errors/api-error";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { parseProductQuery } from "@/lib/validations/catalog.schema";
import { listProducts } from "@/services/products.service";

/**
 * GET /api/products
 *
 * Public catalogue search. Supports `q`, `category`, `brand`, `minPrice`,
 * `maxPrice`, `minRating`, `inStock`, `featured`, `sort`, `page`, `limit`.
 * Only published products are ever returned (enforced in the service).
 * Invalid params answer 400 with the Zod issues.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const parsed = parseProductQuery(params);

  if (!parsed.success) {
    throw new BadRequestError("Invalid query parameters", parsed.issues);
  }

  const { items, meta } = await listProducts(parsed.data);

  return okWithMeta(items, meta);
});
