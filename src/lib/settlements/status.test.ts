import { describe, expect, it } from "vitest";

import type { CodSettlementStatus } from "@/models/CodSettlement";
import {
  assertSettlementTransitionsComplete,
  canTransitionSettlement,
  isTerminalSettlementStatus,
  nextSettlementStatuses,
  SETTLEMENT_TRANSITIONS,
} from "./status";

/**
 * COD settlement state machine (Phase 16 — §7). The service refuses
 * illegal jumps with these rules; only real events move a record
 * forward — nothing reaches `remitted` without a staff confirmation.
 */
describe("settlement status transitions", () => {
  const ALL: CodSettlementStatus[] = ["open", "collected", "remitted", "void"];

  it("has a transition entry for every status", () => {
    expect(() => assertSettlementTransitionsComplete()).not.toThrow();
    expect(Object.keys(SETTLEMENT_TRANSITIONS).sort()).toEqual([...ALL].sort());
  });

  it("walks the happy path open → collected → remitted", () => {
    expect(canTransitionSettlement("open", "collected")).toBe(true);
    expect(canTransitionSettlement("collected", "remitted")).toBe(true);
  });

  it("allows voiding while cash is outstanding", () => {
    expect(canTransitionSettlement("open", "void")).toBe(true);
    expect(canTransitionSettlement("collected", "void")).toBe(true);
  });

  it("rejects skips, backwards moves and no-ops", () => {
    expect(canTransitionSettlement("open", "remitted")).toBe(false);
    expect(canTransitionSettlement("collected", "open")).toBe(false);
    expect(canTransitionSettlement("remitted", "collected")).toBe(false);
    expect(canTransitionSettlement("void", "open")).toBe(false);
    for (const status of ALL) {
      expect(canTransitionSettlement(status, status)).toBe(false);
    }
  });

  it("treats remitted and void as terminal", () => {
    expect(isTerminalSettlementStatus("remitted")).toBe(true);
    expect(isTerminalSettlementStatus("void")).toBe(true);
    expect(isTerminalSettlementStatus("open")).toBe(false);
    expect(isTerminalSettlementStatus("collected")).toBe(false);
    expect(nextSettlementStatuses("remitted")).toEqual([]);
    expect(nextSettlementStatuses("void")).toEqual([]);
    expect(nextSettlementStatuses("open")).toEqual(["collected", "void"]);
    expect(nextSettlementStatuses("collected")).toEqual(["remitted", "void"]);
  });
});
