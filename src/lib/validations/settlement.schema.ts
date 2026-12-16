import { z } from "zod";

import { PAGINATION, SETTLEMENT_STATUSES } from "@/config/constants";

/**
 * COD settlement schemas (Phase 16 — §7).
 *
 * Admin list query (`?q=&status=&page=&limit=`) plus the two staff
 * actions. Both actions demand a *reason of record* — a remittance
 * reference (bank transfer id, cash-memo number) or a void reason —
 * because `remitted` is the one state transition no callback can
 * ever prove: the operator's own words are the audit trail.
 */

export const listSettlementsQuerySchema = z.object({
  q: z.string().trim().max(100, "Search term is too long").optional(),
  status: z.enum(["all", ...SETTLEMENT_STATUSES]).default("all"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListSettlementsQuery = z.infer<typeof listSettlementsQuerySchema>;

/** Body of `POST /api/admin/settlements/[id]/remittance`. */
export const remittanceSchema = z.object({
  reference: z
    .string()
    .trim()
    .min(3, "A remittance reference is required (bank transfer id, memo number, …)")
    .max(200, "Reference is too long"),
});

export type RemittanceInput = z.infer<typeof remittanceSchema>;

/** Body of `POST /api/admin/settlements/[id]/void`. */
export const voidSettlementSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "A reason is required")
    .max(500, "Reason is too long"),
});

export type VoidSettlementInput = z.infer<typeof voidSettlementSchema>;

/**
 * Lenient parse for the dashboard page: bad address-bar values fall
 * back to defaults field-by-field (same contract as the other list
 * pages — a page must never 500 because someone edited the URL).
 *
 * The page maps its `?settle=` param onto `status` before calling
 * this, so settlement filters and the shipment list's `?status=`
 * never share a key.
 */
export function parseSettlementsQuery(
  raw: Record<string, string>,
): ListSettlementsQuery {
  const result: ListSettlementsQuery = listSettlementsQuerySchema.parse({});

  for (const key of Object.keys(
    listSettlementsQuerySchema.shape,
  ) as (keyof ListSettlementsQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listSettlementsQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}
