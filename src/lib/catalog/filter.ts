import type { QueryFilter } from "mongoose";

import type { ProductSort } from "@/config/constants";
import type { ProductSchemaType } from "@/models/Product";
import type { ListProductsQuery } from "@/lib/validations/catalog.schema";

/**
 * Pure query construction for the product catalogue.
 *
 * Kept free of database access so the filter/sort rules can be unit-tested
 * directly: given a validated query, the exact MongoDB filter is deterministic.
 */

export interface ProductFilterContext {
  /** Resolved category id — only applied when the slug existed. */
  categoryId?: string;
  /** Resolved brand id — only applied when the slug existed. */
  brandId?: string;
}

/** Escapes user input so it is matched literally inside `$regex`. */
export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds the MongoDB filter for a storefront product query.
 *
 * Always scopes to `status: "published"` unless the caller overrides it —
 * draft and archived products must never leak to customers.
 */
export function buildProductFilter(
  query: ListProductsQuery,
  context: ProductFilterContext = {},
): QueryFilter<ProductSchemaType> {
  const filter: QueryFilter<ProductSchemaType> = {
    status: "published",
  };

  if (query.q) {
    const pattern = escapeRegex(query.q);
    filter.$or = [
      { name: { $regex: pattern, $options: "i" } },
      { description: { $regex: pattern, $options: "i" } },
      { sku: { $regex: pattern, $options: "i" } },
      { tags: { $regex: pattern, $options: "i" } },
    ];
  }

  if (context.categoryId) {
    filter.category = context.categoryId;
  }

  if (context.brandId) {
    filter.brand = context.brandId;
  }

  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    filter.price = {};
    if (query.minPrice !== undefined) filter.price.$gte = query.minPrice;
    if (query.maxPrice !== undefined) filter.price.$lte = query.maxPrice;
  }

  if (query.minRating !== undefined) {
    filter["rating.average"] = { $gte: query.minRating };
  }

  if (query.inStock === "true") {
    filter.stock = { $gt: 0 };
  }

  if (query.featured === "true") {
    filter.isFeatured = true;
  }

  return filter;
}

/** Maps a validated sort key to a deterministic MongoDB sort document. */
export function buildProductSort(sort: ProductSort): Record<string, 1 | -1> {
  switch (sort) {
    case "price_asc":
      return { price: 1, _id: 1 };
    case "price_desc":
      return { price: -1, _id: -1 };
    case "popular":
      return { soldCount: -1, createdAt: -1, _id: -1 };
    case "newest":
    default:
      return { createdAt: -1, _id: -1 };
  }
}
