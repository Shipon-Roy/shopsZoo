import { z } from "zod";

import {
  ORDER_STATUSES,
  PAGINATION,
  PAYMENT_METHODS,
} from "@/config/constants";
import { objectIdSchema } from "./common";

/**
 * Checkout / order schemas.
 *
 * `createOrderSchema` carries the shipping address and a *declared*
 * payment method only — never prices, never totals. The server recomputes
 * every number from the cart and the live catalogue (see
 * `src/lib/orders/pricing.ts`).
 */

export const shippingAddressSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, "Full name is required")
    .max(80, "Name is too long"),
  phone: z
    .string()
    .trim()
    .min(6, "A contact phone number is required")
    .max(20, "Phone number is too long")
    .regex(/^\+?[0-9][0-9\s-]*$/, "Phone number may contain digits, spaces and dashes"),
  addressLine1: z
    .string()
    .trim()
    .min(3, "Street address is required")
    .max(200, "Address is too long"),
  addressLine2: z.string().trim().max(200, "Address is too long").optional(),
  city: z.string().trim().min(1, "City is required").max(80, "City is too long"),
  /**
   * District — required because every courier provider (Phase 16) routes
   * by district; stored on the order so a booking can be made later.
   */
  district: z
    .string()
    .trim()
    .min(1, "District is required")
    .max(80, "District is too long"),
  /** Thana / area within the district, when the customer knows it. */
  area: z.string().trim().max(80, "Area is too long").optional(),
  postalCode: z.string().trim().max(12, "Postal code is too long").optional(),
  country: z
    .string()
    .trim()
    .min(2, "Country is required")
    .max(60, "Country is too long")
    .default("Bangladesh"),
});

export type ShippingAddressInput = z.infer<typeof shippingAddressSchema>;

export const createOrderSchema = z.object({
  shippingAddress: shippingAddressSchema,
  note: z.string().trim().max(500, "Note is too long").optional(),
  /** Declared intent only; the server verifies the method is supported. */
  paymentMethod: z.enum(PAYMENT_METHODS).default("cod"),
  /**
   * Optional coupon code (Phase 11) — the shape is checked here, every
   * rule and the discount amount are recomputed server-side in
   * `validateCouponForOrder()`.
   */
  couponCode: z
    .string()
    .trim()
    .min(3, "Coupon code is too short")
    .max(40, "Coupon code is too long")
    .regex(
      /^[A-Za-z0-9_-]+$/,
      "Coupon code may contain letters, numbers, dashes and underscores",
    )
    .optional(),
  /**
   * Idempotency key (Phase 14, §18): a client-generated token that
   * identifies one checkout *attempt*. Retrying with the same key
   * returns the order the first attempt created instead of placing a
   * second one. The shape is checked here; ownership and uniqueness are
   * enforced by the `(user, idempotencyKey)` partial unique index and
   * the early replay lookup in `placeOrder()`.
   */
  idempotencyKey: z
    .string()
    .trim()
    .min(8, "Idempotency key is too short")
    .max(64, "Idempotency key is too long")
    .regex(
      /^[A-Za-z0-9_-]+$/,
      "Idempotency key may contain letters, numbers, dashes and underscores",
    )
    .optional(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

/** Admin status transition body. */
export const setOrderStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES, {
    error: `Status must be one of: ${ORDER_STATUSES.join(", ")}`,
  }),
  note: z.string().trim().max(500, "Note is too long").optional(),
});

export type SetOrderStatusInput = z.infer<typeof setOrderStatusSchema>;

/** Admin order list: `?q=&status=&page=&limit=`. */
export const listOrdersQuerySchema = z.object({
  q: z.string().trim().max(100, "Search term is too long").optional(),
  status: z.enum(["all", ...ORDER_STATUSES]).default("all"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

/** Customer order history: `?page=&limit=`. */
export const listMyOrdersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListMyOrdersQuery = z.infer<typeof listMyOrdersQuerySchema>;

/**
 * Page-friendly parse of `?q=&status=&page=&limit=` for the dashboard
 * orders table. API routes parse strictly (400 on bad input); a page must
 * never 500 because someone edited the address bar, so every field falls
 * back to its default independently. Optional keys are walked from the
 * *schema shape* — `parse({})` never materialises them.
 */
export function parseOrdersQuery(raw: Record<string, string>): ListOrdersQuery {
  const result: ListOrdersQuery = listOrdersQuerySchema.parse({});

  for (const key of Object.keys(listOrdersQuerySchema.shape) as (keyof ListOrdersQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listOrdersQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}

/** Lenient `?page=` parse for the customer history page. */
export function parseMyOrdersQuery(raw: Record<string, string>): ListMyOrdersQuery {
  const result: ListMyOrdersQuery = listMyOrdersQuerySchema.parse({});

  for (const key of Object.keys(listMyOrdersQuerySchema.shape) as (keyof ListMyOrdersQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listMyOrdersQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}

/** Shared id param for order routes (`/api/orders/[id]`). */
export const orderIdParamSchema = z.object({ id: objectIdSchema });
