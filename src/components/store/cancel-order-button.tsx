"use client";

import { useState } from "react";
import { Loader2, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

/**
 * "Cancel order" button on the confirmation page.
 *
 * The API only cancels while the order is still `pending` (anything
 * else answers 409 with a friendly message), and the server restocks
 * the inventory — the button simply surfaces that result.
 */
export function CancelOrderButton({
  orderId,
  orderNumber,
}: {
  orderId: string;
  orderNumber: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    if (
      !window.confirm(
        `Cancel order ${orderNumber}? This cannot be undone.`,
      )
    ) {
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await api.post(`/orders/${orderId}/cancel`);
      router.refresh();
    } catch (caught) {
      setError(getApiErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="destructive"
        size="sm"
        disabled={busy}
        onClick={cancel}
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" data-slot="icon" />
        ) : (
          <XCircle className="size-4" data-slot="icon" />
        )}
        {busy ? "Cancelling…" : "Cancel order"}
      </Button>
      {error ? (
        <p role="alert" className="max-w-64 text-right text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
