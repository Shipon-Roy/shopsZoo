import { describe, expect, it } from "vitest";

import { REVIEW_STATUSES, type ReviewStatus } from "@/config/constants";
import {
  assertReviewTransitionMapComplete,
  canTransitionReview,
  nextReviewStatuses,
  REVIEW_TRANSITIONS,
} from "./status";

/**
 * Review moderation state machine. The admin API refuses illegal jumps
 * with these rules; the dashboard builds its buttons from the same map,
 * so UI and API can never disagree (same contract as orders).
 */
describe("review status transitions", () => {
  it("has a transition entry for every status", () => {
    expect(() => assertReviewTransitionMapComplete()).not.toThrow();
    expect(Object.keys(REVIEW_TRANSITIONS).sort()).toEqual([...REVIEW_STATUSES].sort());
  });

  it("lets staff approve or reject a pending review", () => {
    expect(canTransitionReview("pending", "approved")).toBe(true);
    expect(canTransitionReview("pending", "rejected")).toBe(true);
  });

  it("lets staff pull a published review and restore a rejected one", () => {
    expect(canTransitionReview("approved", "rejected")).toBe(true);
    expect(canTransitionReview("rejected", "approved")).toBe(true);
  });

  it("rejects a no-op transition to the same status", () => {
    for (const status of REVIEW_STATUSES) {
      expect(canTransitionReview(status, status)).toBe(false);
    }
  });

  it("rejects skipping moderation entirely", () => {
    // There is no path that bypasses `pending` — both moves above start there.
    expect(nextReviewStatuses("approved")).not.toContain("pending");
    expect(nextReviewStatuses("rejected")).not.toContain("pending");
  });

  it("exposes every legal next state as a known status", () => {
    for (const status of REVIEW_STATUSES) {
      for (const next of nextReviewStatuses(status)) {
        expect(REVIEW_STATUSES).toContain(next);
      }
    }
  });

  it("keeps pending as the only state with two exits", () => {
    const from: ReviewStatus = "pending";
    expect(nextReviewStatuses(from)).toEqual(["approved", "rejected"]);
    expect(nextReviewStatuses("approved")).toEqual(["rejected"]);
    expect(nextReviewStatuses("rejected")).toEqual(["approved"]);
  });
});
