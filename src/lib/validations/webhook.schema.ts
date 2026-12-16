import { z } from "zod";

import { PAGINATION, WEBHOOK_EVENT_STATUSES } from "@/config/constants";

/**
 * Courier webhook event schemas (Phase 16 — §7).
 *
 * Admin list query only: `?q=&status=&provider=&page=&limit=`. The
 * POST body of a webhook is never parsed with zod — it is verified
 * against the provider's HMAC first and stored raw, because a signed
 * payload is evidence, not input we get to normalize.
 */

export const listWebhookEventsQuerySchema = z.object({
  q: z.string().trim().max(100, "Search term is too long").optional(),
  status: z.enum(["all", ...WEBHOOK_EVENT_STATUSES]).default("all"),
  provider: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListWebhookEventsQuery = z.infer<
  typeof listWebhookEventsQuerySchema
>;
