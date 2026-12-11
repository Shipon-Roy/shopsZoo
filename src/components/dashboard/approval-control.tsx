"use client";

import { CheckCircle2, Clock, Send, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";
import type { ProductApprovalStatus } from "@/models/Product";

const APPROVAL_LABEL: Record<ProductApprovalStatus, string> = {
  pending: "Awaiting approval",
  approved: "Approved",
  rejected: "Rejected",
};

const APPROVAL_VARIANT: Record<
  ProductApprovalStatus,
  "default" | "secondary" | "outline" | "destructive"
> = {
  pending: "outline",
  approved: "secondary",
  rejected: "destructive",
};

interface ApprovalControlProps {
  productId: string;
  approval: { status: ProductApprovalStatus; note?: string; at?: Date | null };
  /** Requires `products:approve` — without it the control is read-only. */
  canApprove: boolean;
}

/**
 * The approval workflow actions on the product detail page (S3).
 *
 * `reject` needs a note (the server rejects note-less rejections), so it
 * collects one through a confirm prompt; `submit` is the creator asking
 * for another look after a rejection. All transitions end in
 * `router.refresh()` so the card shows the server's answer, not an
 * optimistic guess.
 */
export function ApprovalControl({ productId, approval, canApprove }: ApprovalControlProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(action: "submit" | "approve" | "reject", note?: string) {
    if (pending) return;
    setPending(true);
    setError(null);

    try {
      await api.post(`/admin/products/${productId}/approval`, {
        action,
        ...(note ? { note } : {}),
      });
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  function reject() {
    const note = window.prompt("Why is this product being rejected? (required)");
    if (note === null) return; // cancelled
    const trimmed = note.trim();
    if (!trimmed) {
      setError("A rejection needs a note — the reason is sent to the creator.");
      return;
    }
    void act("reject", trimmed);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={APPROVAL_VARIANT[approval.status]}>
          {approval.status === "approved" ? (
            <CheckCircle2 className="size-3" data-slot="icon" />
          ) : approval.status === "pending" ? (
            <Clock className="size-3" data-slot="icon" />
          ) : (
            <XCircle className="size-3" data-slot="icon" />
          )}
          {APPROVAL_LABEL[approval.status]}
        </Badge>
        {approval.at ? (
          <span className="text-xs text-muted-foreground">
            {new Date(approval.at).toLocaleString("en-GB")}
          </span>
        ) : null}
      </div>

      {approval.note ? (
        <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          Reviewer note: {approval.note}
        </p>
      ) : null}

      {canApprove && approval.status === "pending" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={pending}
            onClick={() => void act("approve")}
          >
            <CheckCircle2 className="size-3.5" data-slot="icon" />
            Approve
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={pending}
            onClick={reject}
          >
            <XCircle className="size-3.5" data-slot="icon" />
            Reject
          </Button>
        </div>
      ) : null}

      {approval.status === "rejected" ? (
        <div className="space-y-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => void act("submit")}
          >
            <Send className="size-3.5" data-slot="icon" />
            Resubmit for approval
          </Button>
          {!canApprove ? (
            <p className="text-xs text-muted-foreground">
              Fix the issues above, then resubmit. A reviewer holding{" "}
              <code>products:approve</code> decides.
            </p>
          ) : null}
        </div>
      ) : null}

      {!canApprove && approval.status === "pending" ? (
        <p className="text-xs text-muted-foreground">
          A reviewer holding <code>products:approve</code> must approve this
          product before it can be published.
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
