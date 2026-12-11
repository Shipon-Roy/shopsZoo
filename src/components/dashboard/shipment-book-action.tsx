"use client";

import { useState } from "react";
import { Loader2, Truck } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { SHIPMENT_COURIERS } from "@/config/constants";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";
import { courierLabel } from "@/components/store/shipment-status-badge";

/**
 * "Book shipment" action on the order detail page (requires
 * `orders:create_shipment` — the button only renders with it).
 *
 * The body only selects the courier: recipient, address and COD amount
 * are read from the order server-side. Server answers (400 unconfirmed
 * / terminal, 409 already booked) are surfaced verbatim.
 */
export function ShipmentBookAction({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [courier, setCourier] = useState<string>(SHIPMENT_COURIERS[0]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function book() {
    if (pending) return;
    setPending(true);
    setError(null);

    try {
      await api.post(`/admin/orders/${orderId}/shipment`, { courier });
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect
          value={courier}
          onChange={(event) => setCourier(event.target.value)}
          aria-label="Courier"
          className="w-auto"
        >
          {SHIPMENT_COURIERS.map((id) => (
            <option key={id} value={id}>
              {courierLabel(id)}
            </option>
          ))}
        </NativeSelect>
        <Button type="button" size="sm" disabled={pending} onClick={() => void book()}>
          {pending ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <Truck className="size-4" data-slot="icon" />
          )}
          {pending ? "Booking…" : "Book shipment"}
        </Button>
      </div>

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
