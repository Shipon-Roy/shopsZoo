import { describe, expect, it } from "vitest";

import { SHIPMENT_STATUSES, type ShipmentStatus } from "@/config/constants";
import {
  assertShipmentTransitionMapComplete,
  canTransitionShipment,
  isTerminalShipmentStatus,
  nextShipmentStatuses,
  SHIPMENT_TRANSITIONS,
} from "./status";

/**
 * Shipment state machine. The admin API refuses illegal jumps with
 * these rules; the dashboard builds its buttons from the same map, so
 * UI and API can never disagree (same contract as orders and reviews).
 */
describe("shipment status transitions", () => {
  it("has a transition entry for every status", () => {
    expect(() => assertShipmentTransitionMapComplete()).not.toThrow();
    expect(Object.keys(SHIPMENT_TRANSITIONS).sort()).toEqual(
      [...SHIPMENT_STATUSES].sort(),
    );
  });

  it("walks the happy path booked → in_transit → out_for_delivery → delivered", () => {
    expect(canTransitionShipment("booked", "in_transit")).toBe(true);
    expect(canTransitionShipment("in_transit", "out_for_delivery")).toBe(true);
    expect(canTransitionShipment("out_for_delivery", "delivered")).toBe(true);
  });

  it("refuses skipping stages", () => {
    expect(canTransitionShipment("booked", "delivered")).toBe(false);
    expect(canTransitionShipment("booked", "out_for_delivery")).toBe(false);
    expect(canTransitionShipment("in_transit", "delivered")).toBe(false);
  });

  it("marks delivered as the only terminal state", () => {
    expect(isTerminalShipmentStatus("delivered")).toBe(true);
    for (const status of SHIPMENT_STATUSES) {
      if (status === "delivered") continue;
      expect(isTerminalShipmentStatus(status)).toBe(false);
    }
  });

  it("lets any active state fail and a failure retry in_transit", () => {
    for (const status of ["booked", "in_transit", "out_for_delivery"] as const) {
      expect(canTransitionShipment(status, "failed")).toBe(true);
    }
    expect(canTransitionShipment("failed", "in_transit")).toBe(true);
    // A delivered package never fails — it is done.
    expect(canTransitionShipment("delivered", "failed")).toBe(false);
  });

  it("rejects a no-op transition to the same status", () => {
    for (const status of SHIPMENT_STATUSES) {
      expect(canTransitionShipment(status, status)).toBe(false);
    }
  });

  it("exposes every legal next state as a known status", () => {
    for (const status of SHIPMENT_STATUSES) {
      for (const next of nextShipmentStatuses(status)) {
        expect(SHIPMENT_STATUSES).toContain(next);
      }
    }
  });

  it("keeps failed recoverable but delivered final", () => {
    const from: ShipmentStatus = "failed";
    expect(nextShipmentStatuses(from)).toEqual(["in_transit"]);
    expect(nextShipmentStatuses("delivered")).toEqual([]);
  });
});
