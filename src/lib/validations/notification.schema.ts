import { z } from "zod";

import { PAGINATION } from "@/config/constants";

/**
 * Notification inbox query (Phase 8).
 *
 * The list is always scoped to the signed-in viewer's own rows by the
 * service — `status` only chooses between "everything" and "unread".
 * The route parses strictly (400 on garbage); the dashboard page uses
 * the lenient helper below.
 */

export const listNotificationsQuerySchema = z.object({
  status: z.enum(["all", "unread"]).default("all"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

/**
 * Lenient parse for the dashboard page: bad address-bar values fall
 * back to defaults field-by-field (same contract as the other list
 * pages — a page must never 500 because someone edited the URL).
 */
export function parseNotificationsQuery(
  raw: Record<string, string>,
): ListNotificationsQuery {
  const result: ListNotificationsQuery = listNotificationsQuerySchema.parse({});

  for (const key of Object.keys(listNotificationsQuerySchema.shape) as (keyof ListNotificationsQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listNotificationsQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}
