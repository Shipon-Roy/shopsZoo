import { SHIPMENT_STATUSES, type ShipmentStatus } from "@/config/constants";

/**
 * Shipment state machine — the single source of truth for which
 * courier-status changes are legal. The admin API validates against
 * this map, the dashboard renders options from it, and the tests
 * assert both agree.
 *
 *   booked ──▶ in_transit ──▶ out_for_delivery ──▶ delivered
 *        └────────┴──────────────┘   (failed from any active state;
 *                                     failed ──▶ in_transit retries)
 *
 * `delivered` is terminal. This machine is deliberately independent
 * of the order machine (`src/lib/orders/status.ts`): a shipment
 * records what the courier did, an order records what the store
 * confirmed — staff advance both, nothing couples them implicitly.
 */
export const SHIPMENT_TRANSITIONS: Record<
  ShipmentStatus,
  readonly ShipmentStatus[]
> = {
  booked: ["in_transit", "failed"],
  in_transit: ["out_for_delivery", "failed"],
  out_for_delivery: ["delivered", "failed"],
  failed: ["in_transit"],
  delivered: [],
};

/** Legal next statuses from `from` (empty for terminal states). */
export function nextShipmentStatuses(
  from: ShipmentStatus,
): readonly ShipmentStatus[] {
  return SHIPMENT_TRANSITIONS[from] ?? [];
}

export function canTransitionShipment(
  from: ShipmentStatus,
  to: ShipmentStatus,
): boolean {
  return nextShipmentStatuses(from).includes(to);
}

export function isTerminalShipmentStatus(status: ShipmentStatus): boolean {
  return nextShipmentStatuses(status).length === 0;
}

/** Exhaustiveness guard — every constant must have a transition entry. */
export function assertShipmentTransitionMapComplete(): void {
  for (const status of SHIPMENT_STATUSES) {
    if (!(status in SHIPMENT_TRANSITIONS)) {
      throw new Error(
        `Missing transition entry for shipment status "${status}"`,
      );
    }
  }
}
