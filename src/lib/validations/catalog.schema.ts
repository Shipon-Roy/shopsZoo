import { z } from "zod";

import { PAGINATION, PRODUCT_SORT_OPTIONS, STOREFRONT_PAGE_SIZE } from "@/config/constants";

/** URL slug format — mirrors `slugify()` output. */
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(120, "Slug is too long")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid slug");

/** Route param for category / brand / product pages. */
export const slugParamSchema = z.object({ slug: slugSchema });

/**
 * Query string for `GET /api/products` and the storefront listing page.
 *
 * The page parses this with `safeParse` and falls back to defaults so a
 * hand-edited URL can never 500; the API route parses strictly and answers
 * 400 for invalid input.
 */
export const listProductsQuerySchema = z.object({
  q: z.string().trim().max(200, "Search term is too long").optional(),
  category: slugSchema.optional(),
  brand: slugSchema.optional(),
  minPrice: z.coerce.number().min(0, "Price cannot be negative").optional(),
  maxPrice: z.coerce.number().min(0, "Price cannot be negative").optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  /** Present-and-"true" toggles; an absent or "false" value means no filter. */
  inStock: z.enum(["true", "false"]).optional(),
  featured: z.enum(["true", "false"]).optional(),
  sort: z.enum(PRODUCT_SORT_OPTIONS).default("newest"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(48).default(STOREFRONT_PAGE_SIZE),
});

export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

/** Query with every default applied — the fallback for unparseable input. */
export function defaultProductQuery(): ListProductsQuery {
  return listProductsQuerySchema.parse({});
}

/**
 * Normalises raw query params before validation:
 * - empty strings (`?minPrice=`) are dropped, so they never coerce to `0`;
 * - repeated params keep only the first value;
 * - `undefined` entries are dropped.
 */
function cleanParams(params: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(params)) {
    const normalized = Array.isArray(value) ? value[0] : value;
    if (normalized === undefined || normalized === null || normalized === "") continue;
    cleaned[key] = normalized;
  }

  return cleaned;
}

/**
 * Validates product-list query params without ever throwing.
 *
 * Both the storefront listing page (falls back to defaults so a hand-edited
 * URL can never 500) and `GET /api/products` (answers 400 with the issues)
 * go through this single entry point.
 */
export function parseProductQuery(
  params: Record<string, unknown>,
):
  | { success: true; data: ListProductsQuery }
  | { success: false; issues: z.ZodIssue[] } {
  const result = listProductsQuerySchema.safeParse(cleanParams(params));

  if (result.success) return { success: true, data: result.data };
  return { success: false, issues: result.error.issues };
}
