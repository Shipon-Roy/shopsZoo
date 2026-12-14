import { z } from "zod";

import {
  PAGINATION,
  REVIEW_SORT_OPTIONS,
  REVIEW_STATUSES,
} from "@/config/constants";
import { objectIdSchema } from "./common";

/**
 * Review schemas.
 *
 * `createReviewSchema` never carries a status (always starts `pending`),
 * a user or an order — those are derived server-side from the session
 * and the eligibility check (see `reviews.service.ts`).
 */

export const createReviewSchema = z.object({
  rating: z
    .coerce.number()
    .int("Rating must be a whole number")
    .min(1, "Rating must be at least 1")
    .max(5, "Rating cannot exceed 5"),
  title: z.string().trim().max(100, "Title is too long").optional(),
  body: z
    .string()
    .trim()
    .min(10, "Please write at least 10 characters")
    .max(2000, "Review is too long"),
});

export type CreateReviewInput = z.infer<typeof createReviewSchema>;

/**
 * Edit-your-own-review body (Phase 14, §11) — the same fields as
 * creation: rating bounds and body length are identical, only ownership
 * and the current moderation state differ (enforced in the service).
 */
export const updateReviewSchema = createReviewSchema;

export type UpdateReviewInput = z.infer<typeof updateReviewSchema>;

/** Public review list: `?sort=&page=&limit=`. */
export const listReviewsQuerySchema = z.object({
  sort: z.enum(REVIEW_SORT_OPTIONS).default("newest"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListReviewsQuery = z.infer<typeof listReviewsQuerySchema>;

/** Admin moderation list: `?q=&status=&page=&limit=`. */
export const listAdminReviewsQuerySchema = z.object({
  q: z.string().trim().max(100, "Search term is too long").optional(),
  status: z.enum(["all", ...REVIEW_STATUSES]).default("all"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListAdminReviewsQuery = z.infer<typeof listAdminReviewsQuerySchema>;

/** Admin moderation body: `{ status, note? }` — never `pending`. */
export const setReviewStatusSchema = z.object({
  status: z.enum(["approved", "rejected"], {
    error: `Status must be one of: ${["approved", "rejected"].join(", ")}`,
  }),
  note: z.string().trim().max(500, "Note is too long").optional(),
});

export type SetReviewStatusInput = z.infer<typeof setReviewStatusSchema>;

/**
 * Lenient parse helpers for pages: API routes parse strictly (400 on
 * bad input), but a page must never 500 because someone edited the
 * address bar — every field falls back to its default independently.
 * Optional keys are walked from the *schema shape* (`parse({})` never
 * materialises them).
 */

/** Lenient `?sort=&page=&limit=` for the PDP review list. */
export function parseReviewsQuery(raw: Record<string, string>): ListReviewsQuery {
  const result: ListReviewsQuery = listReviewsQuerySchema.parse({});

  for (const key of Object.keys(listReviewsQuerySchema.shape) as (keyof ListReviewsQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listReviewsQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}

/** Lenient `?q=&status=&page=&limit=` for the dashboard table. */
export function parseAdminReviewsQuery(
  raw: Record<string, string>,
): ListAdminReviewsQuery {
  const result: ListAdminReviewsQuery = listAdminReviewsQuerySchema.parse({});

  for (const key of Object.keys(listAdminReviewsQuerySchema.shape) as (keyof ListAdminReviewsQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listAdminReviewsQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}

/** Shared id param for review routes (`/api/admin/reviews/[id]`). */
export const reviewIdParamSchema = z.object({ id: objectIdSchema });
