import { z } from "zod";

import { PAGINATION } from "@/config/constants";

/** MongoDB ObjectId as accepted from the URL path or query string. */
export const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid id format");

/** Standard `?page=&limit=` query parameters. */
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/** Free-text search term used across list endpoints. */
export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
});

export type SearchQuery = z.infer<typeof searchQuerySchema>;
