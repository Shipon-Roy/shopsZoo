"use client";

import { RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

interface VersionRestoreActionProps {
  productId: string;
  versionId: string;
  version: number;
}

/**
 * Restores one historical version of a product.
 *
 * The restore endpoint appends a *new* version row instead of rewriting
 * history, so the confirmation says exactly that: the current state is
 * saved to history first and nothing is lost. Requires `products:update`
 * (the page this renders on is already gated by it).
 */
export function VersionRestoreAction({ productId, versionId, version }: VersionRestoreActionProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restore() {
    if (pending) return;
    const confirmed = window.confirm(
      `Restore version ${version}? The current values are saved to history first — nothing is lost.`,
    );
    if (!confirmed) return;

    setPending(true);
    setError(null);

    try {
      await api.post(`/admin/products/${productId}/versions/${versionId}/restore`);
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() => void restore()}
      >
        <RotateCcw className="size-3.5" data-slot="icon" />
        {pending ? "Restoring…" : "Restore"}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
