import { describe, expect, it } from "vitest";

import {
  WEBHOOK_CLOCK_SKEW_SECONDS,
  signWebhookBody,
  verifyWebhookSignature,
} from "./signature";

/**
 * Webhook HMAC (Phase 16 — §7). The scheme must stay byte-identical
 * to what the docs promise providers, so one case pins it against a
 * precomputed digest — changing the scheme can never slip through
 * refactoring unnoticed.
 */
describe("signWebhookBody", () => {
  it("matches the documented precomputed digest", () => {
    // hex(hmac_sha256("whsec_test", `1700000000.{"a":1}`)) computed
    // outside this codebase — the literal is the contract.
    expect(signWebhookBody("whsec_test", "1700000000", '{"a":1}')).toBe(
      "38877139021993b830af32feea6e18a8da83eb2f6e49ee50bd9e4cf4ca4d3789",
    );
  });

  it("covers both timestamp and body", () => {
    const base = signWebhookBody("s", "1700000000", '{"a":1}');
    expect(signWebhookBody("s", "1700000001", '{"a":1}')).not.toBe(base);
    expect(signWebhookBody("s", "1700000000", '{"a":2}')).not.toBe(base);
    expect(signWebhookBody("other", "1700000000", '{"a":1}')).not.toBe(base);
  });
});

describe("verifyWebhookSignature", () => {
  const secret = "whsec_test";
  const body = '{"type":"shipment.delivered","trackingNumber":"TRK-1"}';

  /** Signs with a timestamp offset from now (seconds). */
  function sign(offsetSeconds: number): { timestamp: string; signature: string } {
    const timestamp = String(Math.floor(Date.now() / 1000) + offsetSeconds);
    return { timestamp, signature: signWebhookBody(secret, timestamp, body) };
  }

  it("accepts a correctly signed, fresh request", () => {
    const { timestamp, signature } = sign(0);
    expect(
      verifyWebhookSignature({ secret, timestamp, body, signature }),
    ).toBe(true);
  });

  it("rejects a wrong secret, body or timestamp", () => {
    const { timestamp, signature } = sign(0);
    expect(
      verifyWebhookSignature({
        secret: "wrong",
        timestamp,
        body,
        signature,
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        secret,
        timestamp,
        body: body + " ",
        signature,
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        secret,
        timestamp: String(Number(timestamp) + 1),
        body,
        signature,
      }),
    ).toBe(false);
  });

  it("rejects a replay outside the clock-skew window", () => {
    const stale = sign(-(WEBHOOK_CLOCK_SKEW_SECONDS + 5));
    expect(
      verifyWebhookSignature({ secret, ...stale, body }),
    ).toBe(false);

    const future = sign(WEBHOOK_CLOCK_SKEW_SECONDS + 5);
    expect(
      verifyWebhookSignature({ secret, ...future, body }),
    ).toBe(false);
  });

  it("rejects malformed signatures and timestamps without throwing", () => {
    const { timestamp } = sign(0);
    const cases = [
      { signature: "" },
      { signature: "not-hex-but-64-chars-long-not-hex-but-64-chars-lo" },
      { signature: "abc" },
      { signature: "g".repeat(64) },
      { signature: "0".repeat(62) }, // wrong length
    ];
    for (const extra of cases) {
      expect(
        verifyWebhookSignature({ secret, timestamp, body, ...extra }),
      ).toBe(false);
    }
    expect(
      verifyWebhookSignature({
        secret,
        timestamp: "not-a-timestamp",
        body,
        signature: "0".repeat(64),
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        secret: "",
        timestamp,
        body,
        signature: "0".repeat(64),
      }),
    ).toBe(false);
  });
});
