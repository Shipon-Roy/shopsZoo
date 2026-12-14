"use client";

import { CheckCircle2, Lock, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { OrderStatusBadge } from "@/components/store/order-status-badge";
import { Button } from "@/components/ui/button";
import type { OrderStatus } from "@/config/constants";
import { nextStatuses } from "@/lib/orders/status";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  processing: "Processing",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  returned: "Returned",
};

interface OrderStatusControlProps {
  orderId: string;
  status: OrderStatus;
  /** Requires `orders:update_status` — without it, no forward moves. */
  canUpdate: boolean;
  /** Requires `orders:cancel` — cancelling restocks inventory. */
  canCancel: boolean;
}

/**
 * Advances an order through its lifecycle (pending → confirmed →
 * processing → shipped → delivered) or cancels it.
 *
 * The available buttons come from the same state machine the API
 * enforces (`nextStatuses()`), so the UI never offers an illegal jump;
 * the server re-validates anyway and answers 400/403/409, which is
 * surfaced below. Cancel is rendered only with `orders:cancel`.
 */
export function OrderStatusControl({
  orderId,
  status: current,
  canUpdate,
  canCancel,
}: OrderStatusControlProps) {
  const router = useRouter();
  const [status, setStatus] = useState<OrderStatus>(current);
  const [pending, setPending] = useState<OrderStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const options = nextStatuses(status);
  const actionable = options.filter((option) =>
    option === "cancelled" ? canCancel : canUpdate,
  );
  const readOnly = actionable.length === 0;

  async function change(next: OrderStatus) {
    if (pending) return;

    setPending(next);
    setError(null);

    try {
      await api.post(`/admin/orders/${orderId}/status`, { status: next });
      setStatus(next);
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(null);
    }
  }

  if (readOnly) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <OrderStatusBadge status={status} />
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3.5" data-slot="icon" />
          {status === "cancelled" || status === "returned"
            ? "This order is finished — no further status changes."
            : "Changing the status needs the orders:update_status permission."}
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label="Change order status"
        className="flex flex-wrap items-center gap-2"
      >
        <OrderStatusBadge status={status} />
        <span aria-hidden="true" className="text-xs text-muted-foreground">
          →
        </span>
        {actionable.map((option) => {
          const cancelling = option === "cancelled";
          return (
            <Button
              key={option}
              type="button"
              size="sm"
              variant={cancelling ? "destructive" : "outline"}
              disabled={pending !== null}
              onClick={() => void change(option)}
            >
              {pending === option ? (
                <CheckCircle2 className="size-4 animate-pulse" data-slot="icon" />
              ) : cancelling ? (
                <XCircle className="size-4" data-slot="icon" />
              ) : null}
              {cancelling ? "Cancel order" : `Mark ${STATUS_LABEL[option]}`}
            </Button>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        {options.length === 0
          ? "This order has reached its final state."
          : `Allowed next: ${options.map((option) => STATUS_LABEL[option]).join(", ")}.`}
        {!canCancel && options.includes("cancelled") ? (
          <> Cancelling needs the orders:cancel permission.</>
        ) : null}
      </p>

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
