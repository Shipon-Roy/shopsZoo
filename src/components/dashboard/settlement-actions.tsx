"use client";

import { Ban, Banknote, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

type Mode = "remit" | "void" | null;

/**
 * Row actions for a COD settlement (Phase 16 — §7), rendered only
 * with `courier:manage_delivery` (the API enforces it regardless).
 *
 * `collected` rows can be confirmed remitted (a **required**
 * reference — no callback can prove a payout, so the operator's words
 * are the audit trail) or voided; `open` rows can only be voided. The
 * form opens inline in the row, submits with Enter, cancels with
 * Escape, and surfaces server answers (400 illegal state, 403, 409)
 * verbatim below the input.
 */
export function SettlementActions({
  settlementId,
  status,
}: {
  settlementId: string;
  status: "open" | "collected";
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open(next: Mode) {
    setMode(next);
    setValue("");
    setError(null);
  }

  async function submit() {
    const trimmed = value.trim();
    if (pending || !mode || !trimmed) return;

    setPending(true);
    setError(null);

    try {
      if (mode === "remit") {
        await api.post(`/admin/settlements/${settlementId}/remittance`, {
          reference: trimmed,
        });
      } else {
        await api.post(`/admin/settlements/${settlementId}/void`, {
          reason: trimmed,
        });
      }
      setMode(null);
      setValue("");
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (!mode) {
    return (
      <div className="flex items-center justify-end gap-1">
        {status === "collected" ? (
          <Button type="button" size="sm" variant="outline" onClick={() => open("remit")}>
            Mark remitted
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" onClick={() => open("void")}>
          Void
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={
            mode === "remit"
              ? "Transfer id, memo number…"
              : "Why is this written off?"
          }
          aria-label={mode === "remit" ? "Remittance reference" : "Void reason"}
          className="h-8 w-44 text-xs"
          onKeyDown={(event) => {
            if (event.key === "Enter") void submit();
            if (event.key === "Escape") open(null);
          }}
        />
        <Button
          type="button"
          size="sm"
          disabled={pending || !value.trim()}
          onClick={() => void submit()}
          aria-label={mode === "remit" ? "Confirm remittance" : "Confirm void"}
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : mode === "remit" ? (
            <Banknote className="size-4" data-slot="icon" />
          ) : (
            <Ban className="size-4" data-slot="icon" />
          )}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => open(null)}
        >
          Cancel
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
