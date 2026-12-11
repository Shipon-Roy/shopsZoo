import { REVIEW_STATUSES, type ReviewStatus } from "@/config/constants";

/**
 * Review moderation state machine — the single source of truth for
 * which status changes are legal. The admin API validates against this
 * map, the dashboard builds its buttons from it, and the tests assert
 * both agree (same pattern as `src/lib/orders/status.ts`).
 *
 *   pending ──▶ approved ──▶ rejected
 *       └──────▶ rejected ──▶ approved
 *
 * A published review can be pulled (`approved → rejected`) and a wrong
 * rejection restored (`rejected → approved`); re-submitting the status
 * the review already has is rejected as a no-op (400).
 */
export const REVIEW_TRANSITIONS: Record<ReviewStatus, readonly ReviewStatus[]> = {
  pending: ["approved", "rejected"],
  approved: ["rejected"],
  rejected: ["approved"],
};

/** Legal next states from `from`. */
export function nextReviewStatuses(from: ReviewStatus): readonly ReviewStatus[] {
  return REVIEW_TRANSITIONS[from] ?? [];
}

export function canTransitionReview(from: ReviewStatus, to: ReviewStatus): boolean {
  return nextReviewStatuses(from).includes(to);
}

/** Exhaustiveness guard — every constant must have a transition entry. */
export function assertReviewTransitionMapComplete(): void {
  for (const status of REVIEW_STATUSES) {
    if (!(status in REVIEW_TRANSITIONS)) {
      throw new Error(`Missing transition entry for review status "${status}"`);
    }
  }
}
