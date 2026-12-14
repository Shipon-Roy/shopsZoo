import { ORDER_STATUSES, type OrderStatus } from "@/config/constants";

/**
 * Order state machine — the single source of truth for which status
 * changes are legal. The admin API validates against this map, the
 * dashboard renders options from it, and the tests assert both agree.
 *
 *   pending ──▶ confirmed ──▶ processing ──▶ shipped ──▶ delivered
 *        └──────────┴─────────────┘   (cancelled from any active state)
 *                                                 └──▶ returned
 *
 * `delivered`, `cancelled` and `returned` are terminal. A return is a
 * staff decision on an already-delivered order (Phase 14) — it puts the
 * units back exactly like a cancellation does.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["processing", "cancelled"],
  processing: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: ["returned"],
  cancelled: [],
  returned: [],
};

/** Legal next states from `from` (empty for terminal states). */
export function nextStatuses(from: OrderStatus): readonly OrderStatus[] {
  return ORDER_TRANSITIONS[from] ?? [];
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return nextStatuses(from).includes(to);
}

export function isTerminalStatus(status: OrderStatus): boolean {
  return nextStatuses(status).length === 0;
}

/** A customer may abandon an order only while it awaits confirmation. */
export function isCustomerCancellable(status: OrderStatus): boolean {
  return status === "pending";
}

/** Exhaustiveness guard — every constant must have a transition entry. */
export function assertTransitionMapComplete(): void {
  for (const status of ORDER_STATUSES) {
    if (!(status in ORDER_TRANSITIONS)) {
      throw new Error(`Missing transition entry for order status "${status}"`);
    }
  }
}
