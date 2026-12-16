import { createHmac } from "node:crypto";

import { getEnv } from "@/config/env";
import { ApiError, BadRequestError } from "@/lib/errors/api-error";

import type { BookedShipment, BookShipmentInput, CourierAdapter } from "./types";

/**
 * Generic HTTP courier provider (Phase 16 — §7) — the first *real*
 * integration in the registry, deliberately generic instead of tied
 * to one vendor we cannot verify from here.
 *
 * Contract (any endpoint implementing it can be booked against):
 *
 *   POST {COURIER_API_URL}/bookings
 *   content-type: application/json
 *   x-courier-key:       {COURIER_API_KEY}
 *   x-courier-timestamp: {unix seconds}
 *   x-courier-signature: hex(hmac_sha256(COURIER_API_SECRET, `${timestamp}.${body}`))
 *
 *   body   → { orderNumber, recipientName, recipientPhone, address, codAmount }
 *   2xx    → { trackingNumber: string, trackingUrl?: string }
 *
 * Honesty rules:
 *  - `isAvailable()` is false without URL + key + secret, so the
 *    booking select marks it unavailable instead of failing later;
 *  - a rejection, timeout or malformed answer throws a **502** with
 *    the provider's own message — never a fabricated tracking number;
 *  - the signature covers the timestamp as well as the body, so a
 *    captured request cannot be replayed outside its window.
 */

const REQUEST_TIMEOUT_MS = 10_000;

/** `hex(hmac_sha256(secret, `${timestamp}.${body}`))` — exported for tests. */
export function signCourierRequest(
  secret: string,
  timestamp: string,
  body: string,
): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

function providerConfigured(): boolean {
  const env = tryEnv();
  return Boolean(env?.COURIER_API_URL && env?.COURIER_API_KEY && env?.COURIER_API_SECRET);
}

/** `getEnv()` throws on an invalid env; a courier problem must not. */
function tryEnv() {
  try {
    return getEnv();
  } catch {
    return null;
  }
}

function baseUrl(): string {
  const url = tryEnv()?.COURIER_API_URL;
  if (!url) {
    throw new BadRequestError(
      'Courier "http" is not configured (set COURIER_API_URL, COURIER_API_KEY and COURIER_API_SECRET)',
    );
  }
  return url.replace(/\/+$/, "");
}

export const httpCourier: CourierAdapter = {
  id: "http",
  label: "HTTP courier API",

  isAvailable(): boolean {
    return providerConfigured();
  },

  async book(input: BookShipmentInput): Promise<BookedShipment> {
    const env = tryEnv();
    const key = env?.COURIER_API_KEY;
    const secret = env?.COURIER_API_SECRET;
    if (!env?.COURIER_API_URL || !key || !secret) {
      throw new BadRequestError(
        'Courier "http" is not configured (set COURIER_API_URL, COURIER_API_KEY and COURIER_API_SECRET)',
      );
    }

    const body = JSON.stringify({
      orderNumber: input.orderNumber,
      recipientName: input.recipientName,
      recipientPhone: input.recipientPhone,
      address: input.address,
      codAmount: input.codAmount,
    });
    const timestamp = Math.floor(Date.now() / 1000).toString();

    let response: Response;
    try {
      response = await fetch(`${baseUrl()}/bookings`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-courier-key": key,
          "x-courier-timestamp": timestamp,
          "x-courier-signature": signCourierRequest(secret, timestamp, body),
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new ApiError(
        502,
        "courier_unavailable",
        `Courier "http" is unreachable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 300).trim();
      throw new ApiError(
        502,
        "courier_unavailable",
        `Courier "http" rejected the booking (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
      );
    }

    const data = (await response.json().catch(() => null)) as {
      trackingNumber?: unknown;
    } | null;

    if (!data || typeof data.trackingNumber !== "string" || !data.trackingNumber.trim()) {
      throw new ApiError(
        502,
        "courier_unavailable",
        'Courier "http" answered 2xx without a trackingNumber',
      );
    }

    return { trackingNumber: data.trackingNumber.trim().slice(0, 64) };
  },

  trackingUrl(trackingNumber: string): string | undefined {
    const template = tryEnv()?.COURIER_TRACKING_URL;
    if (!template) return undefined;
    return template.replace("{trackingNumber}", encodeURIComponent(trackingNumber));
  },
};
