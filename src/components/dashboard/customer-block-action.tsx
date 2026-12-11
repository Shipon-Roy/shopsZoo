"use client";

import { Ban, Loader2, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

interface CustomerBlockActionProps {
  customerId: string;
  email: string;
  isBlocked: boolean;
}

/**
 * Block / unblock a customer account.
 *
 * Renders only when the actor holds `customers:block` (the page gates
 * it); the API demands the same permission again server-side. The
 * request is a POST to `/block` with the target state — a no-op
 * answers 400, surfaced verbatim here. Blocking is immediate: the auth
 * guards re-read `isBlocked` on every request, so the customer loses
 * access at once.
 */
export function CustomerBlockAction({
  customerId,
  email,
  isBlocked,
}: CustomerBlockActionProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    const message = isBlocked
      ? `Unblock ${email}? They will be able to sign in again immediately.`
      : `Block ${email}? They will be signed out and unable to sign in.`;
    if (!window.confirm(message)) return;

    setPending(true);
    setError(null);

    try {
      await api.post(`/admin/customers/${customerId}/block`, {
        isBlocked: !isBlocked,
      });
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        type="button"
        variant={isBlocked ? "outline" : "destructive"}
        size="sm"
        disabled={pending}
        onClick={handleClick}
      >
        {pending ? (
          <Loader2 className="size-4 animate-spin" data-slot="icon" />
        ) : isBlocked ? (
          <ShieldCheck className="size-4" data-slot="icon" />
        ) : (
          <Ban className="size-4" data-slot="icon" />
        )}
        {isBlocked ? "Unblock customer" : "Block customer"}
      </Button>
      {error ? (
        <span role="alert" className="max-w-64 text-xs leading-snug text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  );
}
