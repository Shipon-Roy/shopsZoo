"use client";

import { Ban, Loader2, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

interface ModeratorToggleBlockProps {
  moderatorId: string;
  name: string;
  isBlocked: boolean;
}

/**
 * Quick block / unblock from the moderator list. The PATCH endpoint is
 * Super Admin only and re-checks the role server-side.
 */
export function ModeratorToggleBlock({
  moderatorId,
  name,
  isBlocked,
}: ModeratorToggleBlockProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    const message = isBlocked
      ? `Unblock ${name}? They will be able to sign in again immediately.`
      : `Block ${name}? They will lose dashboard access at once.`;
    if (!window.confirm(message)) return;

    setPending(true);
    setError(null);

    try {
      await api.patch(`/moderators/${moderatorId}`, { isBlocked: !isBlocked });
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
      >
        {pending ? (
          <Loader2 className="size-4 animate-spin" data-slot="icon" />
        ) : isBlocked ? (
          <ShieldCheck className="size-4" data-slot="icon" />
        ) : (
          <Ban className="size-4" data-slot="icon" />
        )}
        {isBlocked ? "Unblock" : "Block"}
      </Button>
      {error ? (
        <span
          role="alert"
          className="max-w-48 text-xs leading-snug text-destructive"
        >
          {error}
        </span>
      ) : null}
    </span>
  );
}
