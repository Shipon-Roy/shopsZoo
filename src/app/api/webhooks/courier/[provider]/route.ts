import type { NextRequest } from "next/server";
import { z } from "zod";

import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { processCourierWebhook } from "@/services/webhooks.service";

interface Ctx {
  params: Promise<{ provider: string }>;
}

/** Registry keys are simple slugs (`manual`, `http`, …). */
const providerParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9-]+$/, "Unknown courier provider");

/**
 * POST /api/webhooks/courier/[provider] — signed courier webhook
 * receiver (Phase 16 — §7), intentionally unauthenticated: trust
 * comes from the HMAC, not a session.
 *
 * Contract (documented in the README):
 *
 *   x-courier-timestamp: {unix seconds}
 *   x-courier-signature: hex(hmac_sha256(COURIER_WEBHOOK_SECRET, `${timestamp}.${rawBody}`))
 *   x-courier-event-id:  optional (the signed body's `eventId` wins)
 *
 * Answers: 200 for processed / ignored / duplicate (a duplicate is an
 * acknowledgment, never a re-run), 401 for a missing webhook secret or
 * a bad signature/stale timestamp (nothing touches the database), 400
 * for a body that is not a JSON object, 404 for an unregistered
 * provider, 500 when processing failed — the stored `failed` row is
 * retried by the provider's next redelivery.
 */
export const POST = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const provider = providerParamSchema.parse((await ctx.params).provider);
  const rawBody = await req.text();

  return ok(await processCourierWebhook(provider, rawBody, req.headers));
});
