import { z } from "zod";

import { PAGINATION, SHIPMENT_COURIERS, SHIPMENT_STATUSES } from "@/config/constants";

/**
 * Shipment schemas (Phase 7).
 *
 * The booking body only picks a courier — the recipient, address and
 * COD amount come from the order server-side, never from the request.
 * `setShipmentStatusSchema` never accepts `booked`: that is the state
 * a shipment is *created* in, so a "back to booked" jump is rejected
 * by validation before the state machine ever sees it.
 */

export const bookShipmentSchema = z.object({
  courier: z.enum(SHIPMENT_COURIERS).default("manual"),
});

export type CreateShipmentInput = z.infer<typeof bookShipmentSchema>;

/** Admin shipment list: `?q=&status=&page=&limit=`. */
export const listShipmentsQuerySchema = z.object({
  q: z.string().trim().max(100, "Search term is too long").optional(),
  status: z.enum(["all", ...SHIPMENT_STATUSES]).default("all"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListShipmentsQuery = z.infer<typeof listShipmentsQuerySchema>;

/** Status body: `{ status, note? }` — never `booked`. */
export const setShipmentStatusSchema = z.object({
  status: z.enum(
    ["in_transit", "out_for_delivery", "delivered", "failed"],
    {
      error: `Status must be one of: ${["in_transit", "out_for_delivery", "delivered", "failed"].join(", ")}`,
    },
  ),
  note: z.string().trim().max(500, "Note is too long").optional(),
});

export type SetShipmentStatusInput = z.infer<typeof setShipmentStatusSchema>;

/**
 * Lenient parse for the dashboard page: bad address-bar values fall
 * back to defaults field-by-field (same contract as the other list
 * pages — a page must never 500 because someone edited the URL).
 */
export function parseShipmentsQuery(
  raw: Record<string, string>,
): ListShipmentsQuery {
  const result: ListShipmentsQuery = listShipmentsQuerySchema.parse({});

  for (const key of Object.keys(listShipmentsQuerySchema.shape) as (keyof ListShipmentsQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listShipmentsQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}
