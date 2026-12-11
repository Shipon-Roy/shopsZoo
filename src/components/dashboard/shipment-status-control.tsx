"use client";

import { CheckCircle2, Lock, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ShipmentStatusBadge } from "@/components/store/shipment-status-badge";
import { Button } from "@/components/ui/button";
import type { ShipmentStatus } from "@/config/constants";
import { nextShipmentStatuses } from "@/lib/shipments/status";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

const LABELS: Record<ShipmentStatus, string> = {
  booked: "Booked",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  failed: "Mark failed",
};

interface ShipmentStatusControlProps {
  shipmentId: string;
  status: ShipmentStatus;
  /** Requires `courier:manage_delivery` — without it, no buttons. */
  canManage: boolean;
  /** The order page keeps its own Status column, so it passes false. */
  showBadge?: boolean;
}

/**
 * Advances a shipment through its courier lifecycle (the same state
 * machine the API enforces — `nextShipmentStatuses()`), so the UI
 * never offers an illegal jump; the server re-validates anyway and
 * answers 400/403/409, which is surfaced below. The `note` field is
 * optional and lands in the activity log.
 */
export function ShipmentStatusControl({
  shipmentId,
  status: current,
  canManage,
  showBadge = true,
}: ShipmentStatusControlProps) {
  const router = useRouter();
  const [status, setStatus] = useState<ShipmentStatus>(current);
  const [pending, setPending] = useState<ShipmentStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const options = canManage ? nextShipmentStatuses(status) : [];

  async function change(next: ShipmentStatus) {
    if (pending) return;

    setPending(next);
    setError(null);

    try {
      await api.post(`/admin/shipments/${shipmentId}/status`, { status: next });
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
        {showBadge ? <ShipmentStatusBadge status={status} /> : null}
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3.5" data-slot="icon" />
          {canManage
            ? "This shipment is delivered — no further moves."
            : "Moving shipments needs the courier:manage_delivery permission."}
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label="Change shipment status"
        className="flex flex-wrap items-center gap-2"
      >
        {showBadge ? <ShipmentStatusBadge status={status} /> : null}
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
            variant={option === "failed" ? "destructive" : "outline"}
            disabled={pending !== null}
            onClick={() => void change(option)}
          >
            {pending === option ? (
              <CheckCircle2 className="size-4 animate-pulse" data-slot="icon" />
            ) : option === "failed" ? (
              <XCircle className="size-4" data-slot="icon" />
            ) : (
              <CheckCircle2 className="size-4" data-slot="icon" />
            )}
            {LABELS[option]}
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
