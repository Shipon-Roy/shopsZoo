import { z } from "zod";

/**
 * Sales time-series report query (Phase 15 — §13).
 *
 * The period is the **bucket granularity** over a bounded window:
 * `weekly` (last 12 weeks), `monthly` (last 12 months) and `yearly`
 * (last 5 years) are the offered defaults; `from` / `to` (UTC calendar
 * dates, `YYYY-MM-DD`) override the window when present. The span is
 * capped so an arbitrary range can never turn a dashboard load into an
 * unbounded collection scan — the `placedAt` index bounds the match,
 * the cap bounds the zero-fill loop.
 */

export const REPORT_PERIODS = ["weekly", "monthly", "yearly"] as const;

export type ReportPeriod = (typeof REPORT_PERIODS)[number];

/** Hard ceiling on any report window, regardless of the period. */
export const MAX_REPORT_SPAN_DAYS = 3_660; // 10 years

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export const salesReportQuerySchema = z.object({
  period: z.enum(REPORT_PERIODS).default("monthly"),
  from: z
    .string()
    .trim()
    .regex(datePattern, "from must be a calendar date (YYYY-MM-DD)")
    .optional(),
  to: z
    .string()
    .trim()
    .regex(datePattern, "to must be a calendar date (YYYY-MM-DD)")
    .optional(),
});

export type SalesReportQuery = z.infer<typeof salesReportQuerySchema>;

/**
 * Lenient parse for the dashboard page: an address-bar value outside
 * the allowed set falls back to the default (monthly) instead of
 * erroring — the same convention as the analytics range switcher.
 */
export function parseSalesReportQuery(
  raw: Record<string, string>,
): SalesReportQuery {
  const result = salesReportQuerySchema.parse({});

  const period = raw.period;
  if (period !== undefined) {
    const parsed = salesReportQuerySchema.safeParse({ period });
    if (parsed.success) result.period = parsed.data.period;
  }

  for (const key of ["from", "to"] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = salesReportQuerySchema.safeParse({ [key]: value });
    if (parsed.success) result[key] = parsed.data[key];
  }

  return result;
}
