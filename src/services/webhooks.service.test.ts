import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Webhook ingestion auth gates (Phase 16 — §7).
 *
 * Every check in this file runs *before* any database work — an
 * unauthenticated request must never reach the database — so the
 * tests need no Mongo at all. The service is loaded through the same
 * `resetModules + stubEnv + dynamic import` dance as `env.test.ts`
 * because `getEnv()` caches per module instance, and after a reset
 * the service throws its *own* copy of the error classes: assertions
 * therefore read `statusCode` structurally instead of with
 * `instanceof`.
 */

const VALID_URI = "mongodb+srv://user:pass@cluster0.mongodb.net/shopszoo";

function stubEnv(overrides: Record<string, string | undefined>) {
  vi.resetModules();
  vi.stubEnv("MONGODB_URI", VALID_URI);
  vi.stubEnv("NEXTAUTH_SECRET", "test-secret");
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("COURIER_WEBHOOK_SECRET", overrides.COURIER_WEBHOOK_SECRET);
  return import("@/services/webhooks.service");
}

const EMPTY_HEADERS: Record<string, string> = {};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("processCourierWebhook auth gates", () => {
  it("answers 404 for a provider that is not in the registry", async () => {
    const { processCourierWebhook } = await stubEnv({
      COURIER_WEBHOOK_SECRET: "whsec_test",
    });

    const error = await processCourierWebhook(
      "not-a-courier",
      "{}",
      new Headers(EMPTY_HEADERS),
    ).catch((e: unknown) => e);

    expect((error as { statusCode?: number }).statusCode).toBe(404);
    expect((error as Error).name).toBe("NotFoundError");
  });

  it("answers 401 when no webhook secret is configured (honest rejection)", async () => {
    const { processCourierWebhook } = await stubEnv({
      COURIER_WEBHOOK_SECRET: undefined,
    });

    const error = await processCourierWebhook(
      "manual",
      "{}",
      new Headers(EMPTY_HEADERS),
    ).catch((e: unknown) => e);

    expect((error as { statusCode?: number }).statusCode).toBe(401);
    expect((error as Error).message).toContain("not configured");
  });

  it("answers 401 for a missing, wrong or malformed signature", async () => {
    const { processCourierWebhook } = await stubEnv({
      COURIER_WEBHOOK_SECRET: "whsec_test",
    });
    const body = '{"type":"shipment.in_transit","trackingNumber":"TRK-1"}';
    const timestamp = String(Math.floor(Date.now() / 1000));

    const cases = [
      new Headers({ "x-courier-timestamp": timestamp }),
      new Headers({
        "x-courier-timestamp": timestamp,
        "x-courier-signature": "0".repeat(64),
      }),
      new Headers({
        "x-courier-timestamp": "not-a-timestamp",
        "x-courier-signature": "0".repeat(64),
      }),
    ];

    for (const headers of cases) {
      const error = await processCourierWebhook(
        "manual",
        body,
        headers,
      ).catch((e: unknown) => e);
      expect((error as { statusCode?: number }).statusCode).toBe(401);
      expect((error as Error).name).toBe("UnauthorizedError");
    }
  });

  it("rejects a correctly signed request whose timestamp is stale", async () => {
    const { processCourierWebhook } = await stubEnv({
      COURIER_WEBHOOK_SECRET: "whsec_test",
    });
    const { signWebhookBody } = await import("@/lib/webhooks/signature");

    const body = '{"type":"shipment.in_transit","trackingNumber":"TRK-1"}';
    const stale = String(Math.floor(Date.now() / 1000) - 3600);
    const headers = new Headers({
      "x-courier-timestamp": stale,
      "x-courier-signature": signWebhookBody("whsec_test", stale, body),
    });

    const error = await processCourierWebhook(
      "manual",
      body,
      headers,
    ).catch((e: unknown) => e);

    expect((error as { statusCode?: number }).statusCode).toBe(401);
  });
});
