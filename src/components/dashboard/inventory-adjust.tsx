"use client";

import { useState, type FormEvent } from "react";
import { Loader2, SlidersHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { api, getApiErrorMessage, unwrap } from "@/lib/utils/api-client";
import type { ApiSuccessResponse } from "@/types/api";

/** What the page hands the form: every product's sellable pools. */
export interface AdjustProductOption {
  id: string;
  name: string;
  stock: number;
  variants: { id: string; label: string; stock: number }[];
}

/**
 * Manual stock correction (`POST /api/inventory`).
 *
 * The body carries a signed **delta** and a reason — never the new
 * value. The server re-derives everything and refuses an adjustment
 * that would take a pool below zero (409), so two operators racing on
 * the same product cannot both succeed on stale numbers.
 */
export function InventoryAdjust({ products }: { products: AdjustProductOption[] }) {
  const router = useRouter();
  const [productId, setProductId] = useState("");
  const [variantId, setVariantId] = useState("");
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const selected = products.find((product) => product.id === productId);
  const pool = selected
    ? variantId
      ? selected.variants.find((variant) => variant.id === variantId)
      : { stock: selected.stock, label: null as string | null }
    : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);

    const amount = Number(delta);
    if (!selected) {
      setMessage({ kind: "error", text: "Pick a product first." });
      return;
    }
    if (!Number.isInteger(amount) || amount === 0) {
      setMessage({ kind: "error", text: "Adjustment must be a non-zero whole number." });
      return;
    }
    if (reason.trim().length < 3) {
      setMessage({ kind: "error", text: "Please say why the stock changed (at least 3 characters)." });
      return;
    }

    setBusy(true);
    try {
      const response = await api.post<
        ApiSuccessResponse<{ movement: unknown; stock: number }>
      >("/inventory", {
        product: selected.id,
        ...(variantId ? { variant: variantId } : {}),
        delta: amount,
        reason: reason.trim(),
      });
      const { stock } = unwrap(response);
      setMessage({
        kind: "success",
        text: `Stock is now ${stock} — ${amount > 0 ? `+${amount}` : amount} recorded in the ledger.`,
      });
      setDelta("");
      setReason("");
      router.refresh();
    } catch (error) {
      setMessage({ kind: "error", text: getApiErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-lg border bg-card p-4"
      aria-labelledby="adjust-heading"
    >
      <div className="flex items-center gap-2">
        <SlidersHorizontal className="size-4 text-muted-foreground" data-slot="icon" />
        <h2 id="adjust-heading" className="text-sm font-medium">
          Adjust stock
        </h2>
        <span className="text-xs text-muted-foreground">
          every change is written to the ledger with your name
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="adjust-product">Product</Label>
          <NativeSelect
            id="adjust-product"
            value={productId}
            onChange={(event) => {
              setProductId(event.target.value);
              setVariantId("");
              setMessage(null);
            }}
          >
            <option value="">Choose a product…</option>
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name} ({product.stock})
              </option>
            ))}
          </NativeSelect>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="adjust-variant">Pool</Label>
          <NativeSelect
            id="adjust-variant"
            value={variantId}
            disabled={!selected || selected.variants.length === 0}
            onChange={(event) => {
              setVariantId(event.target.value);
              setMessage(null);
            }}
          >
            <option value="">
              {selected
                ? selected.variants.length === 0
                  ? "Whole product (single SKU)"
                  : "Whole product (rollup)"
                : "Pick a product first"}
            </option>
            {selected?.variants.map((variant) => (
              <option key={variant.id} value={variant.id}>
                {variant.label} ({variant.stock})
              </option>
            ))}
          </NativeSelect>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="adjust-delta">Change (units)</Label>
          <Input
            id="adjust-delta"
            type="number"
            step={1}
            inputMode="numeric"
            value={delta}
            onChange={(event) => {
              setDelta(event.target.value);
              setMessage(null);
            }}
            placeholder="+5 or −3"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="adjust-reason">Reason</Label>
          <Input
            id="adjust-reason"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              setMessage(null);
            }}
            placeholder="Stocktake correction"
            maxLength={200}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? <Loader2 className="size-4 animate-spin" data-slot="icon" /> : null}
          {busy ? "Applying…" : "Apply adjustment"}
        </Button>
        {pool ? (
          <span className="text-xs text-muted-foreground">
            Current pool: <span className="font-medium tabular-nums">{pool.stock}</span>
            {pool.label ? ` · ${pool.label}` : ""}
          </span>
        ) : null}
      </div>

      {message ? (
        <p
          role={message.kind === "error" ? "alert" : "status"}
          className={`text-sm ${
            message.kind === "error" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"
          }`}
        >
          {message.text}
        </p>
      ) : null}
    </form>
  );
}
