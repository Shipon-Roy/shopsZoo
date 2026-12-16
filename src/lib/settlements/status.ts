import type { CodSettlementStatus } from "@/models/CodSettlement";

/**
 * COD settlement state machine — the single source of truth for which
 * settlement changes are legal (Phase 16 — §7).
 *
 *   open ──▶ collected ──▶ remitted   (terminal)
 *      └────▶ void                    (terminal)
 *
 * Driven only by real events: `collected` comes from a delivery
 * transition (staff path or signed provider webhook), `remitted` from
 * an explicit staff confirmation (there is no callback that could
 * prove a payout), `void` from a cancel/return. The service enforces
 * this map with a conditional write, so two moderators clicking at
 * once can never both win.
 */
export const SETTLEMENT_TRANSITIONS: Record<
  CodSettlementStatus,
  readonly CodSettlementStatus[]
> = {
  open: ["collected", "void"],
  collected: ["remitted", "void"],
  remitted: [],
  void: [],
};

/** Legal next states from `from` (empty for terminal states). */
export function nextSettlementStatuses(
  from: CodSettlementStatus,
): readonly CodSettlementStatus[] {
  return SETTLEMENT_TRANSITIONS[from] ?? [];
}

export function canTransitionSettlement(
  from: CodSettlementStatus,
  to: CodSettlementStatus,
): boolean {
  return nextSettlementStatuses(from).includes(to);
}

export function isTerminalSettlementStatus(from: CodSettlementStatus): boolean {
  return nextSettlementStatuses(from).length === 0;
}

/** Exhaustiveness guard — every status must have a transition entry. */
export function assertSettlementTransitionsComplete(): void {
  const statuses: CodSettlementStatus[] = [
    "open",
    "collected",
    "remitted",
    "void",
  ];
  for (const status of statuses) {
    if (!(status in SETTLEMENT_TRANSITIONS)) {
      throw new Error(`Missing transition entry for settlement status "${status}"`);
    }
  }
}
