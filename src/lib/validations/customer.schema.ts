import { z } from "zod";

import { PAGINATION } from "@/config/constants";
import { nameSchema, phoneSchema } from "./auth.schema";

/**
 * Customer management schemas (Phase 8).
 *
 * The profile update exposes name/phone only — the email is the account's
 * login identity and the password is never touched from here (password
 * reset is a separate flow). Blocking lives on its own endpoint so it can
 * demand `customers:block` instead of riding along with
 * `customers:update`.
 */

/** Admin customer list: `?q=&status=&page=&limit=`. */
export const listCustomersQuerySchema = z.object({
  q: z.string().trim().max(200, "Search term is too long").optional(),
  status: z.enum(["all", "active", "blocked"]).default("all"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;

/**
 * Profile edit — at least one field must be present.
 *
 * `phone` accepts a valid number (update), `""` (clear) or `undefined`
 * (leave unchanged) — clearing is explicit so an accidental empty
 * payload never wipes data.
 */
export const updateCustomerSchema = z
  .object({
    name: nameSchema.optional(),
    phone: phoneSchema.or(z.literal("")),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one field to update",
  );

export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

/** Block / unblock body. `reason` lands in the activity-log metadata. */
export const setCustomerBlockSchema = z.object({
  isBlocked: z.boolean(),
  reason: z.string().trim().max(500, "Reason is too long").optional(),
});

export type SetCustomerBlockInput = z.infer<typeof setCustomerBlockSchema>;

/**
 * Lenient parse for the dashboard page: bad address-bar values fall
 * back to defaults field-by-field (same contract as the other list
 * pages — a page must never 500 because someone edited the URL).
 */
export function parseCustomersQuery(
  raw: Record<string, string>,
): ListCustomersQuery {
  const result: ListCustomersQuery = listCustomersQuerySchema.parse({});

  for (const key of Object.keys(listCustomersQuerySchema.shape) as (keyof ListCustomersQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listCustomersQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}
