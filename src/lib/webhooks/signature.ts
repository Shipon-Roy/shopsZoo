import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Courier webhook request signing (Phase 16 — §7).
 *
 * The webhook uses **the same scheme as the booking request**, so a
 * provider implements one HMAC rule for both directions:
 *
 *   x-courier-timestamp: {unix seconds}
 *   x-courier-signature: hex(hmac_sha256(secret, `${timestamp}.${body}`))
 *
 * Verification is constant-time (`timingSafeEqual`) and rejects a
 * timestamp outside `WEBHOOK_CLOCK_SKEW_SECONDS`, so a captured
 * request cannot be replayed outside its window. The timestamp is
 * part of the signed material — stripping or shifting it breaks the
 * signature.
 *
 * NOTE: this module deliberately does NOT import the env config or
 * the courier adapter — it is a pure function of its inputs, which
 * keeps it trivially unit-testable and usable from the route before
 * any DB work happens.
 */

/** Maximum accepted clock skew between us and the provider (seconds). */
export const WEBHOOK_CLOCK_SKEW_SECONDS = 300;

/** `hex(hmac_sha256(secret, `${timestamp}.${body}`))` — exported for tests and the E2E suite. */
export function signWebhookBody(
  secret: string,
  timestamp: string,
  body: string,
): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export interface WebhookSignatureInput {
  secret: string;
  /** Unix seconds as sent in `x-courier-timestamp`. */
  timestamp: string;
  /** The exact raw request body that was signed. */
  body: string;
  /** Hex digest from `x-courier-signature`. */
  signature: string;
}

/**
 * Constant-time verification of a webhook signature.
 *
 * Returns `false` (never throws) for every malformed input: missing
 * pieces, a non-hex or wrong-length signature, a non-numeric
 * timestamp, or one outside the accepted skew window.
 */
export function verifyWebhookSignature(input: WebhookSignatureInput): boolean {
  if (!input.secret || !input.timestamp || !input.signature) return false;

  // Unix seconds only — anything else is outside our contract, and
  // the skew check below would reject it anyway.
  if (!/^\d{1,12}$/.test(input.timestamp)) return false;

  const seconds = Number(input.timestamp);
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - seconds) > WEBHOOK_CLOCK_SKEW_SECONDS) return false;

  // Strict hex + fixed length BEFORE Buffer.from: it would otherwise
  // silently truncate invalid input and timingSafeEqual would throw
  // on a length mismatch.
  if (!/^[0-9a-f]{64}$/i.test(input.signature)) return false;

  const expected = createHmac("sha256", input.secret)
    .update(`${input.timestamp}.${input.body}`)
    .digest();
  const provided = Buffer.from(input.signature, "hex");

  return timingSafeEqual(expected, provided);
}
