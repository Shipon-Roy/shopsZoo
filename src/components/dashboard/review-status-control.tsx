"use client";

import { CheckCircle2, Lock, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ReviewStatusBadge } from "@/components/dashboard/review-status-badge";
import { Button } from "@/components/ui/button";
import type { ReviewStatus } from "@/config/constants";
import { nextReviewStatuses } from "@/lib/reviews/status";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

interface ReviewStatusControlProps {
  reviewId: string;
  status: ReviewStatus;
  /** Requires `reviews:approve` — without it, no moderation buttons. */
  canApprove: boolean;
  /**
   * The list page keeps its own Status column, so it passes `false` to
   * avoid rendering the badge twice.
   */
  showBadge?: boolean;
}

/**
 * Approves or rejects a review from the same state machine the API
 * enforces (`nextReviewStatuses()`), so the UI never offers an illegal
 * jump; the server re-validates anyway and answers 400/403/409, which is
 * surfaced below. Deletion is a separate, stronger action
 * (`DeleteAction` + `reviews:delete`).
 */
export function ReviewStatusControl({
  reviewId,
  status: current,
  canApprove,
  showBadge = true,
}: ReviewStatusControlProps) {
  const router = useRouter();
  const [status, setStatus] = useState<ReviewStatus>(current);
  const [pending, setPending] = useState<ReviewStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const options = canApprove ? nextReviewStatuses(status) : [];

  async function change(next: ReviewStatus) {
    if (pending) return;

    setPending(next);
    setError(null);

    try {
      await api.post(`/admin/reviews/${reviewId}/status`, { status: next });
      setStatus(next);
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(null);
    }
  }

  if (options.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {showBadge ? <ReviewStatusBadge status={status} /> : null}
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3.5" data-slot="icon" />
          {canApprove
            ? "This review is in its final state."
            : "Moderating reviews needs the reviews:approve permission."}
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label="Change review status"
        className="flex flex-wrap items-center gap-2"
      >
        {showBadge ? <ReviewStatusBadge status={status} /> : null}
        {showBadge ? (
          <span aria-hidden="true" className="text-xs text-muted-foreground">
            →
          </span>
        ) : null}
        {options.map((option) => (
          <Button
            key={option}
            type="button"
            size="sm"
            variant={option === "rejected" ? "destructive" : "outline"}
            disabled={pending !== null}
            onClick={() => void change(option)}
          >
            {pending === option ? (
              <CheckCircle2 className="size-4 animate-pulse" data-slot="icon" />
            ) : option === "approved" ? (
              <CheckCircle2 className="size-4" data-slot="icon" />
            ) : (
              <XCircle className="size-4" data-slot="icon" />
            )}
            {option === "approved" ? "Approve" : "Reject"}
          </Button>
        ))}
      </div>

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
