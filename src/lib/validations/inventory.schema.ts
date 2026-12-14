import { z } from "zod";

import { PAGINATION } from "@/config/constants";
import { objectIdSchema } from "./common";

/**
 * Inventory ledger schemas (Phase 14 — §8 / §17).
 *
 * `listInventoryQuerySchema` filters the append-only movement list;
 * `adjustStockSchema` is the manual-correction body behind
 * `POST /api/inventory`. Both are pure shapes — the service owns the
 * stock guard (a delta may never take a pool below zero) and the
 * permission route owns the RBAC check.
 */

export const MOVEMENT_TYPES = ["sale", "restock", "adjustment"] as const;

export const listInventoryQuerySchema = z.object({
  product: objectIdSchema.optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  /** `YYYY-MM-DD` (inclusive day, UTC) — the list renders dates only. */
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "From must be a YYYY-MM-DD date")
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "To must be a YYYY-MM-DD date")
    .optional(),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListInventoryQuery = z.infer<typeof listInventoryQuerySchema>;

export const adjustStockSchema = z.object({
  product: objectIdSchema,
  /** Absent = the single-SKU pool; present = that option's own pool. */
  variant: objectIdSchema.optional(),
  /** Signed whole units; `0` is a no-op and is rejected outright. */
  delta: z
    .number()
    .int("Adjustment must be a whole number")
    .refine((value) => value !== 0, "Adjustment cannot be zero")
    .refine(
      (value) => Math.abs(value) <= 100_000,
      "Adjustment is out of range",
    ),
  reason: z
    .string()
    .trim()
    .min(3, "Please say why the stock changed")
    .max(200, "Reason is too long"),
});

export type AdjustStockInput = z.infer<typeof adjustStockSchema>;

/**
 * Lenient parse helper for the dashboard page: API routes parse
 * strictly (400 on bad input), but a page must never 500 because
 * someone edited the address bar.
 */
export function parseInventoryQuery(raw: Record<string, string>): ListInventoryQuery {
  const result: ListInventoryQuery = listInventoryQuerySchema.parse({});

  for (const key of Object.keys(listInventoryQuerySchema.shape) as (keyof ListInventoryQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listInventoryQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}
