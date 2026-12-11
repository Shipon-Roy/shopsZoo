import { z } from "zod";

/**
 * Analytics range query (Phase 8).
 *
 * Only a fixed set of windows is offered (7 / 30 / 90 days) so the
 * aggregations always run against a bounded, indexed range — an
 * arbitrary `days=99999` would turn every dashboard load into a full
 * collection scan. The page parses leniently and falls back to 30.
 */

export const ANALYTICS_RANGES = [7, 30, 90] as const;

export const analyticsQuerySchema = z.object({
  days: z.coerce
    .number()
    .int("Range must be a whole number of days")
    .refine(
      (value) => (ANALYTICS_RANGES as readonly number[]).includes(value),
      "Range must be 7, 30 or 90 days",
    )
    .default(30),
});

export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

/**
 * Lenient parse for the dashboard page: an address-bar value outside
 * the allowed set falls back to the default (30) instead of erroring.
 */
export function parseAnalyticsQuery(
  raw: Record<string, string>,
): AnalyticsQuery {
  const result: AnalyticsQuery = analyticsQuerySchema.parse({});

  const value = raw.days;
  if (value !== undefined) {
    const parsed = analyticsQuerySchema.safeParse({ days: value });
    if (parsed.success) result.days = parsed.data.days;
  }

  return result;
}
