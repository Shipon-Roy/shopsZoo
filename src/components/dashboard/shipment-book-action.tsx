"use client";

import { useState } from "react";
import { Loader2, Truck } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

/** One provider row from `getProviderStates()` (Phase 16). */
export interface ProviderOption {
  key: string;
  label: string;
  /** `available && enabled` — an unbookable option renders disabled. */
  bookable: boolean;
}

/**
 * "Book shipment" action on the order detail page (requires
 * `orders:create_shipment` — the button only renders with it).
 *
 * The body only selects the courier: recipient, address and COD amount
 * are read from the order server-side. Server answers (400 unconfirmed
 * / terminal / unavailable, 409 already booked) are surfaced verbatim.
 *
 * Phase 16: the server resolves each provider's real state — missing
 * `COURIER_*` credentials or a disabled `courier_providers` row render
 * the option *disabled with a reason* instead of letting the booking
 * fail after the click.
 */
export function ShipmentBookAction({
  orderId,
  providers,
}: {
  orderId: string;
  providers: ProviderOption[];
}) {
  const router = useRouter();
  const bookable = providers.filter((provider) => provider.bookable);
  const [courier, setCourier] = useState<string>(
    bookable[0]?.key ?? providers[0]?.key ?? "",
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = providers.find((provider) => provider.key === courier);
  const canSubmit = Boolean(selected?.bookable) && !pending;

  async function book() {
    if (!canSubmit) return;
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
          {providers.map((provider) => (
            <option key={provider.key} value={provider.key} disabled={!provider.bookable}>
              {provider.label}
              {provider.bookable ? "" : " (unavailable)"}
            </option>
          ))}
        </NativeSelect>
        <Button type="button" size="sm" disabled={!canSubmit} onClick={() => void book()}>
          {pending ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <Truck className="size-4" data-slot="icon" />
          )}
          {pending ? "Booking…" : "Book shipment"}
        </Button>
      </div>

      {bookable.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No courier is bookable right now — configure the provider
          credentials or enable one in the courier settings.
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
