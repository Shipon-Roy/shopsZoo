import { describe, expect, it } from "vitest";

import { ORDER_STATUSES, type OrderStatus } from "@/config/constants";
import {
  assertTransitionMapComplete,
  canTransition,
  isCustomerCancellable,
  isTerminalStatus,
  nextStatuses,
  ORDER_TRANSITIONS,
} from "./status";

/**
 * Order state machine. The admin API refuses illegal jumps with these
 * rules; the dashboard builds its buttons from the same map, so UI and
 * API can never disagree.
 */
describe("order status transitions", () => {
  it("has a transition entry for every status", () => {
    expect(() => assertTransitionMapComplete()).not.toThrow();
    expect(Object.keys(ORDER_TRANSITIONS).sort()).toEqual([...ORDER_STATUSES].sort());
  });

  it("walks the happy path pending → delivered", () => {
    expect(canTransition("pending", "confirmed")).toBe(true);
    expect(canTransition("confirmed", "processing")).toBe(true);
    expect(canTransition("processing", "shipped")).toBe(true);
    expect(canTransition("shipped", "delivered")).toBe(true);
  });

  it("allows cancellation only before shipping", () => {
    expect(canTransition("pending", "cancelled")).toBe(true);
    expect(canTransition("confirmed", "cancelled")).toBe(true);
    expect(canTransition("processing", "cancelled")).toBe(true);
    expect(canTransition("shipped", "cancelled")).toBe(false);
    expect(canTransition("delivered", "cancelled")).toBe(false);
  });

  it("rejects skips and backwards moves", () => {
    expect(canTransition("pending", "shipped")).toBe(false);
    expect(canTransition("pending", "delivered")).toBe(false);
    expect(canTransition("confirmed", "pending")).toBe(false);
    expect(canTransition("delivered", "pending")).toBe(false);
    expect(canTransition("cancelled", "pending")).toBe(false);
    expect(canTransition("shipped", "processing")).toBe(false);
  });

  it("rejects a no-op transition to the same status", () => {
    for (const status of ORDER_STATUSES) {
      expect(canTransition(status, status)).toBe(false);
    }
  });

  it("treats cancelled and returned as terminal, delivered as returnable", () => {
    expect(isTerminalStatus("cancelled")).toBe(true);
    expect(isTerminalStatus("returned")).toBe(true);
    expect(isTerminalStatus("delivered")).toBe(false);
    expect(isTerminalStatus("pending")).toBe(false);
    expect(nextStatuses("cancelled")).toEqual([]);
    expect(nextStatuses("returned")).toEqual([]);
    // Phase 14: the one legal move out of delivered.
    expect(nextStatuses("delivered")).toEqual(["returned"]);
    expect(canTransition("delivered", "returned")).toBe(true);
    expect(canTransition("returned", "delivered")).toBe(false);
    expect(canTransition("cancelled", "returned")).toBe(false);
  });

  it("exposes every legal next state as a known status", () => {
    for (const status of ORDER_STATUSES) {
      for (const next of nextStatuses(status)) {
        expect(ORDER_STATUSES).toContain(next);
      }
    }
  });

  it("lets a customer cancel only a pending order", () => {
    expect(isCustomerCancellable("pending")).toBe(true);
    for (const status of ORDER_STATUSES.filter((s) => s !== "pending")) {
      expect(isCustomerCancellable(status)).toBe(false);
    }
  });

  it("keeps cancelled out of the customer-cancelled path once confirmed", () => {
    const from: OrderStatus = "confirmed";
    expect(canTransition(from, "cancelled")).toBe(true); // admin may still cancel
    expect(isCustomerCancellable(from)).toBe(false); // customer may not
  });
});
