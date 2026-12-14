"use client";

import { CheckCheck, Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

/**
 * "Mark all as read" for a notification inbox.
 *
 * POSTs to the read-all endpoint and re-renders the server component —
 * the badge in the header/sidebar comes from the same request, so it
 * drops in sync with the list. Errors surface next to the button
 * instead of being swallowed. `basePath` selects the inbox:
 * `/notifications` (staff dashboard) or `/account/notifications`
 * (customer, Phase 15) — both endpoints share one service contract.
 */
export function MarkAllReadButton({
  disabled,
  basePath = "/notifications",
}: {
  disabled?: boolean;
  basePath?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setPending(true);
    setError(null);
    try {
      await api.post(`${basePath}/read-all`, {});
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending || disabled}
        onClick={handleClick}
      >
        <CheckCheck className="size-4" data-slot="icon" />
        Mark all as read
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Marks a single notification read from its row. Rendered only for
 * unread rows; the API is idempotent, so a double click is harmless.
 * `basePath` mirrors {@link MarkAllReadButton}.
 */
export function NotificationReadButton({
  id,
  basePath = "/notifications",
}: {
  id: string;
  basePath?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setPending(true);
    setError(null);
    try {
      await api.post(`${basePath}/${id}/read`, {});
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={handleClick}
      >
        <Check className="size-4" data-slot="icon" />
        Mark read
      </Button>
      {error ? (
        <span role="alert" className="max-w-48 text-right text-xs leading-snug text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  );
}
