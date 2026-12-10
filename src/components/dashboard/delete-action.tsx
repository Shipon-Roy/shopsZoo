"use client";

import { Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";
import { cn } from "@/lib/utils";

interface DeleteActionProps {
  /** API path without the `/api` prefix, e.g. `/admin/products/<id>`. */
  path: string;
  /** Confirmation shown before the request is sent. */
  confirmMessage: string;
  /** Navigate here after a successful delete (otherwise just refresh). */
  redirect?: string;
  className?: string;
}

/**
 * Confirms and performs a DELETE, then re-renders the server component.
 *
 * The server is the authority — a 409 (e.g. "products still use this
 * category") is surfaced verbatim next to the button instead of being
 * swallowed, because that message tells the user what to do next.
 */
export function DeleteAction({ path, confirmMessage, redirect, className }: DeleteActionProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    if (!window.confirm(confirmMessage)) return;

    setPending(true);
    setError(null);

    try {
      await api.delete(path);
      if (redirect) router.push(redirect);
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
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={handleClick}
        className={cn("text-destructive hover:text-destructive", className)}
      >
        {pending ? (
          <Loader2 className="size-4 animate-spin" data-slot="icon" />
        ) : (
          <Trash2 className="size-4" data-slot="icon" />
        )}
        Delete
      </Button>
      {error ? (
        <span role="alert" className="max-w-56 text-xs leading-snug text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  );
}
