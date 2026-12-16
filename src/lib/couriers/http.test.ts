import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The generic HTTP courier adapter (Phase 16 — §7).
 *
 * Every test loads a fresh module instance with a controlled env —
 * `getEnv()` caches, so the same trick as `env.test.ts` (resetModules
 * + stubEnv + dynamic import) keeps the cases independent. `fetch` is
 * stubbed globally: the contract assertions (URL, method, signed
 * headers, body) are real, only the network is not.
 *
 * `ApiError`/`BadRequestError` are re-imported from the *same* fresh
 * registry as the adapter — after `resetModules()` the adapter throws
 * its own copy of the error classes, and `toBeInstanceOf` would fail
 * across instances.
 */

const VALID_URI = "mongodb+srv://user:pass@cluster0.mongodb.net/shopszoo";
const COURIER_KEYS = [
  "COURIER_API_URL",
  "COURIER_API_KEY",
  "COURIER_API_SECRET",
  "COURIER_WEBHOOK_SECRET",
  "COURIER_TRACKING_URL",
] as const;

async function loadAdapter(env: Record<string, string | undefined>) {
  vi.resetModules();
  vi.stubEnv("MONGODB_URI", VALID_URI);
  vi.stubEnv("NEXTAUTH_SECRET", "test-secret");
  vi.stubEnv("NODE_ENV", "test");
  for (const key of COURIER_KEYS) {
    vi.stubEnv(key, key in env ? (env[key] as string) : undefined);
  }
  const [http, errors] = await Promise.all([
    import("./http"),
    import("@/lib/errors/api-error"),
  ]);
  return { ...http, ...errors };
}

const CONFIGURED = {
  COURIER_API_URL: "https://courier.example.test/api",
  COURIER_API_KEY: "key-123",
  COURIER_API_SECRET: "secret-456",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

/**
 * Read `statusCode` structurally instead of with `instanceof` — after
 * a module reset the adapter throws its own copy of the error class,
 * so cross-instance `instanceof` lies while the value is correct.
 */
function statusOf(error: unknown): number {
  return error instanceof Error && "statusCode" in error
    ? (error as { statusCode: number }).statusCode
    : Number.NaN;
}

describe("httpCourier.isAvailable", () => {
  it("is false without credentials", async () => {
    const { httpCourier } = await loadAdapter({});
    expect(httpCourier.isAvailable()).toBe(false);
  });

  it("is false with a partial configuration", async () => {
    const { httpCourier } = await loadAdapter({
      COURIER_API_URL: "https://courier.example.test/api",
    });
    expect(httpCourier.isAvailable()).toBe(false);
  });

  it("is true with URL, key and secret", async () => {
    const { httpCourier } = await loadAdapter(CONFIGURED);
    expect(httpCourier.isAvailable()).toBe(true);
  });
});

describe("httpCourier.book", () => {
  const input = {
    orderNumber: "SZ-H000001",
    recipientName: "Http Buyer",
    recipientPhone: "01712-345678",
    address: "12 Green Road, Dhaka",
    codAmount: 130,
  };

  it("posts the documented contract and returns the tracking number", async () => {
    const { httpCourier, signCourierRequest } = await loadAdapter(CONFIGURED);

    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ trackingNumber: "  TRK-9  " }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const booked = await httpCourier.book(input);

    expect(booked).toEqual({ trackingNumber: "TRK-9" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://courier.example.test/api/bookings");
    expect(init.method).toBe("POST");

    const headers = init.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["x-courier-key"]).toBe("key-123");
    expect(headers["x-courier-timestamp"]).toMatch(/^\d{10}$/);
    // The signature must verify against the documented scheme — this
    // is what a real provider would check before trusting the call.
    expect(headers["x-courier-signature"]).toBe(
      signCourierRequest(
        "secret-456",
        headers["x-courier-timestamp"],
        init.body as string,
      ),
    );

    expect(JSON.parse(init.body as string)).toEqual(input);
  });

  it("rejects with 502 when the provider answers non-2xx, carrying its message", async () => {
    const { httpCourier, ApiError } = await loadAdapter(CONFIGURED);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("quota exceeded", { status: 429 })),
    );

    const error = await httpCourier.book(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(statusOf(error)).toBe(502);
    expect((error as Error).message).toContain("HTTP 429");
    expect((error as Error).message).toContain("quota exceeded");
  });

  it("rejects with 502 when the provider is unreachable", async () => {
    const { httpCourier, ApiError } = await loadAdapter(CONFIGURED);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect ECONNREFUSED 10.0.0.1:443");
      }),
    );

    const error = await httpCourier.book(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(statusOf(error)).toBe(502);
    expect((error as Error).message).toContain("unreachable");
  });

  it("rejects a 2xx answer without a tracking number instead of inventing one", async () => {
    const { httpCourier, ApiError } = await loadAdapter(CONFIGURED);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })),
    );

    const error = await httpCourier.book(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(statusOf(error)).toBe(502);
    expect((error as Error).message).toContain("trackingNumber");
  });

  it("fails fast with 400 when the adapter is not configured", async () => {
    const { httpCourier, BadRequestError } = await loadAdapter({});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const error = await httpCourier.book(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestError);
    expect(statusOf(error)).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("httpCourier.trackingUrl", () => {
  it("substitutes the tracking number into the template", async () => {
    const { httpCourier } = await loadAdapter({
      ...CONFIGURED,
      COURIER_TRACKING_URL: "https://track.example.test/{trackingNumber}",
    });
    expect(httpCourier.trackingUrl?.("TRK-1")).toBe(
      "https://track.example.test/TRK-1",
    );
  });

  it("stays undefined without a template (no guessed URL)", async () => {
    const { httpCourier } = await loadAdapter(CONFIGURED);
    expect(httpCourier.trackingUrl?.("TRK-1")).toBeUndefined();
  });
});

describe("signCourierRequest", () => {
  it("is deterministic and covers both timestamp and body", async () => {
    // `signCourierRequest` is a pure function (no env reads), so a
    // direct import is enough here — no module reset needed.
    const { signCourierRequest } = await import("./http");

    const a = signCourierRequest("s", "1700000000", "{\"a\":1}");
    const b = signCourierRequest("s", "1700000000", "{\"a\":1}");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);

    expect(signCourierRequest("s", "1700000001", '{"a":1}')).not.toBe(a);
    expect(signCourierRequest("s", "1700000000", '{"a":2}')).not.toBe(a);
    expect(signCourierRequest("other", "1700000000", '{"a":1}')).not.toBe(a);
  });
});
