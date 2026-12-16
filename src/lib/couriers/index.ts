import { SHIPMENT_COURIERS } from "@/config/constants";
import { BadRequestError } from "@/lib/errors/api-error";

import { manualCourier } from "./manual";
import { httpCourier } from "./http";
import type { CourierAdapter } from "./types";

/**
 * Courier registry — maps `SHIPMENT_COURIERS` ids to their adapter.
 *
 * Adding a provider means: add its id to `SHIPMENT_COURIERS`, implement
 * `CourierAdapter` and register it here. `assertCourierRegistryComplete()`
 * (unit-tested) fails loudly if the two lists ever drift apart, so a
 * constant without an implementation can never be booked by accident.
 */
const ADAPTERS: Record<string, CourierAdapter> = {
  [manualCourier.id]: manualCourier,
  [httpCourier.id]: httpCourier,
};

/** Resolves a validated courier id. @throws BadRequestError when unknown. */
export function getCourier(id: string): CourierAdapter {
  const adapter = ADAPTERS[id];
  if (!adapter) throw new BadRequestError(`Unknown courier "${id}"`);
  return adapter;
}

/** Every registered adapter (for the booking select). */
export function listCouriers(): CourierAdapter[] {
  return Object.values(ADAPTERS);
}

/** True when the id is both a known constant and a registered adapter. */
export function hasCourier(id: string): boolean {
  return id in ADAPTERS;
}

/** Exhaustiveness guard — every constant must have an adapter. */
export function assertCourierRegistryComplete(): void {
  for (const id of SHIPMENT_COURIERS) {
    if (!(id in ADAPTERS)) {
      throw new Error(`Missing courier adapter for "${id}"`);
    }
  }
  for (const id of Object.keys(ADAPTERS)) {
    if (!(SHIPMENT_COURIERS as readonly string[]).includes(id)) {
      throw new Error(`Courier adapter "${id}" has no SHIPMENT_COURIERS entry`);
    }
  }
}
