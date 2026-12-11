import { describe, expect, it } from "vitest";

import { SHIPMENT_COURIERS } from "@/config/constants";
import { ApiError } from "@/lib/errors/api-error";
import {
  assertCourierRegistryComplete,
  getCourier,
  hasCourier,
  listCouriers,
} from "./index";

/**
 * Courier adapter registry. The `manual` adapter books without any
 * network call (in-house delivery), and the exhaustiveness guard
 * keeps `SHIPMENT_COURIERS` and the registered adapters in lockstep —
 * a constant without an implementation can never be booked.
 */
describe("courier registry", () => {
  it("has an adapter for every SHIPMENT_COURIERS constant (and vice versa)", () => {
    expect(() => assertCourierRegistryComplete()).not.toThrow();
    for (const id of SHIPMENT_COURIERS) {
      expect(hasCourier(id)).toBe(true);
    }
  });

  it("resolves every registered courier through getCourier", () => {
    for (const adapter of listCouriers()) {
      expect(getCourier(adapter.id)).toBe(adapter);
      expect(adapter.label.length).toBeGreaterThan(0);
    }
  });

  it("answers 400 for an unknown courier id", () => {
    let error: unknown;
    try {
      getCourier("not-a-courier");
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).statusCode).toBe(400);
  });
});

describe("manual courier adapter", () => {
  const adapter = getCourier("manual");

  it("is always available (no external configuration)", () => {
    expect(adapter.isAvailable()).toBe(true);
  });

  it("books locally and returns a unique SZ- tracking number", async () => {
    const input = {
      orderNumber: "SZ-000001",
      recipientName: "Rahim Uddin",
      recipientPhone: "01712-345678",
      address: "12 Green Road, Dhaka",
      codAmount: 260,
    };

    const first = await adapter.book(input);
    const second = await adapter.book(input);

    expect(first.trackingNumber).toMatch(/^SZ-[0-9a-f]{16}$/);
    expect(second.trackingNumber).not.toBe(first.trackingNumber);
  });

  it("has no external tracking URL (nothing to poll)", () => {
    expect(adapter.trackingUrl).toBeUndefined();
  });
});
