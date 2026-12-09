import { PAGINATION } from "@/config/constants";
import type { PaginationMeta } from "@/types/api";

export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

/**
 * Parses and clamps pagination query parameters.
 * Never trusts raw client input for skip/limit values.
 */
export function parsePagination(
  query: { page?: string | number; limit?: string | number } = {},
): PaginationParams {
  const rawPage = Number(query.page);
  const rawLimit = Number(query.limit);

  const page =
    Number.isFinite(rawPage) && rawPage >= 1
      ? Math.floor(rawPage)
      : PAGINATION.DEFAULT_PAGE;

  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(Math.floor(rawLimit), PAGINATION.MAX_LIMIT)
      : PAGINATION.DEFAULT_LIMIT;

  return { page, limit, skip: (page - 1) * limit };
}

/** Builds pagination metadata from a page result. */
export function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  const totalPages = total > 0 ? Math.ceil(total / limit) : 0;

  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}
