import { z } from "zod";

import { PAGINATION } from "@/config/constants";

/**
 * Activity-log list query (Phase 8).
 *
 * `module` and `action` are free strings on purpose: the audit trail's
 * vocabulary is open (any `recordActivity()` caller may introduce a new
 * module or verb), so the API validates shape and length, not
 * membership. `from`/`to` are calendar days (UTC) — the UI renders
 * timestamps in the viewer's locale, but the filter itself is honest
 * about being a day-granular UTC range.
 */

const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD format")
  .refine(
    (value) => !Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime()),
    "Not a real date",
  );

export const listActivityLogsQuerySchema = z.object({
  q: z.string().trim().max(200, "Search term is too long").optional(),
  module: z.string().trim().max(50, "Module name is too long").optional(),
  action: z.string().trim().max(50, "Action name is too long").optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListActivityLogsQuery = z.infer<typeof listActivityLogsQuerySchema>;

/**
 * Lenient parse for the dashboard page: bad address-bar values fall
 * back to defaults field-by-field (same contract as the other list
 * pages — a page must never 500 because someone edited the URL).
 */
export function parseActivityLogsQuery(
  raw: Record<string, string>,
): ListActivityLogsQuery {
  const result: ListActivityLogsQuery = listActivityLogsQuerySchema.parse({});

  for (const key of Object.keys(listActivityLogsQuerySchema.shape) as (keyof ListActivityLogsQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listActivityLogsQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}
