"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Loader2,
  Minus,
  Plus,
  ShoppingCart,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";
import { formatPrice } from "@/lib/utils/format";
import type { CartView as CartViewModel } from "@/services/cart.service";

/**
 * Interactive cart: per-line quantity steppers, removal and the order
 * summary. Every action calls the API (the server owns quantities,
 * availability and money) and then `router.refresh()` so the hydrated
 * view — and the header badge — re-render from the database, never
 * from an optimistic guess.
 */
export function CartView({ cart }: { cart: CartViewModel }) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function mutate(
    key: string,
    run: () => Promise<unknown>,
  ): Promise<void> {
    setPendingId(key);
    setError(null);
    try {
      await run();
      router.refresh();
    } catch (caught) {
      setError(getApiErrorMessage(caught));
    } finally {
      setPendingId(null);
    }
  }

  const setQty = (lineId: string, qty: number) =>
    mutate(lineId, () => api.patch(`/cart/${lineId}`, { qty }));

  const removeLine = (lineId: string) =>
    mutate(lineId, () => api.delete(`/cart/${lineId}`));

  const clearAll = () => mutate("__clear__", () => api.delete("/cart"));

  if (cart.items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed px-6 py-16 text-center">
        <ShoppingCart className="size-10 text-muted-foreground" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-lg font-semibold">Your cart is empty</p>
          <p className="text-sm text-muted-foreground">
            Browse the catalogue and add something you like.
          </p>
        </div>
        <Button asChild>
          <Link href="/products">Continue shopping</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}

      {cart.orderingPaused ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{cart.orderingPausedMessage}</span>
        </div>
      ) : null}

      {cart.hasUnavailable ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            Some items are no longer available — they are excluded from the
            totals and cannot be ordered. Remove them to continue.
          </span>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* --- line items ------------------------------------------- */}
        <div className="space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {cart.totalQty} item{cart.totalQty === 1 ? "" : "s"} in your cart
            </p>
            <button
              type="button"
              onClick={clearAll}
              disabled={pendingId !== null}
              className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
            >
              {pendingId === "__clear__" ? "Clearing…" : "Clear cart"}
            </button>
          </div>

          {cart.items.map((line) => {
            const busy = pendingId === line.id;
            const lineLink = line.available && line.slug ? `/products/${line.slug}` : null;

            return (
              <div
                key={line.id}
                className={`flex flex-wrap gap-4 rounded-lg border p-3 sm:flex-nowrap ${
                  line.available ? "" : "bg-muted/40 opacity-75"
                }`}
              >
                {/* thumbnail */}
                <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-md bg-muted">
                  {lineLink && line.image ? (
                    <Link href={lineLink} tabIndex={-1} aria-hidden="true">
                      <Image
                        src={line.image.url}
                        alt={line.image.alt}
                        fill
                        sizes="80px"
                        className="object-cover"
                      />
                    </Link>
                  ) : (
                    <div className="flex h-full items-center justify-center text-muted-foreground">
                      <ShoppingCart className="size-6" aria-hidden="true" />
                    </div>
                  )}
                </div>

                {/* name + unit price */}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate text-sm font-medium">
                    {lineLink ? (
                      <Link href={lineLink} className="hover:underline">
                        {line.name}
                      </Link>
                    ) : (
                      line.name
                    )}
                  </p>
                  {line.variantLabel ? (
                    <p className="text-xs text-muted-foreground">
                      <span className="rounded border px-1.5 py-0.5">
                        {line.variantLabel}
                      </span>
                    </p>
                  ) : null}
                  {!line.available ? (
                    <span className="text-xs font-medium text-destructive">
                      No longer available
                    </span>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {formatPrice(line.price)} each
                      {line.stockLimited ? (
                        <span className="ml-2 font-medium text-amber-700 dark:text-amber-400">
                          Only {line.stock} left
                        </span>
                      ) : null}
                    </p>
                  )}
                </div>

                {/* stepper */}
                <div className="flex items-center gap-3">
                  {line.available ? (
                    <div
                      className="flex items-center rounded-md border"
                      role="group"
                      aria-label={`Quantity for ${line.name}`}
                    >
                      <button
                        type="button"
                        aria-label={`Decrease quantity of ${line.name}`}
                        disabled={busy || line.qty <= 1}
                        onClick={() => setQty(line.id, line.qty - 1)}
                        className="flex h-9 w-9 items-center justify-center text-muted-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Minus className="size-4" aria-hidden="true" />
                      </button>
                      <span className="w-9 text-center text-sm font-medium tabular-nums">
                        {busy ? <Loader2 className="mx-auto size-4 animate-spin" aria-hidden="true" /> : line.qty}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase quantity of ${line.name}`}
                        disabled={busy || line.qty >= line.maxQty}
                        onClick={() => setQty(line.id, line.qty + 1)}
                        className="flex h-9 w-9 items-center justify-center text-muted-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Plus className="size-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground" aria-hidden="true">
                      —
                    </span>
                  )}

                  <div className="w-24 text-right text-sm font-semibold tabular-nums">
                    {formatPrice(line.lineTotal)}
                  </div>

                  <button
                    type="button"
                    aria-label={`Remove ${line.name} from cart`}
                    disabled={pendingId !== null}
                    onClick={() => removeLine(line.id)}
                    className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {busy ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="size-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* --- summary ------------------------------------------------ */}
        <aside className="h-fit space-y-4 rounded-lg border p-4 lg:sticky lg:top-24">
          <h2 className="text-base font-semibold">Order summary</h2>

          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd className="tabular-nums">{formatPrice(cart.totals.subtotal)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Shipping</dt>
              <dd className="tabular-nums">
                {cart.totals.shippingFee === 0 ? (
                  <span className="text-emerald-700 dark:text-emerald-400">Free</span>
                ) : (
                  formatPrice(cart.totals.shippingFee)
                )}
              </dd>
            </div>
            <div className="flex justify-between border-t pt-2 text-base font-semibold">
              <dt>Total</dt>
              <dd className="tabular-nums">{formatPrice(cart.totals.total)}</dd>
            </div>
          </dl>

          {!cart.totals.freeShipping ? (
            <p className="text-xs text-muted-foreground">
              Add {formatPrice(cart.shipping.freeOver - cart.totals.subtotal)} more to
              get free shipping.
            </p>
          ) : (
            <p className="text-xs text-emerald-700 dark:text-emerald-400">
              You&apos;ve unlocked free shipping.
            </p>
          )}

          {cart.orderingPaused ? (
            <Button size="lg" className="w-full" disabled>
              Checkout paused
            </Button>
          ) : (
            <Button asChild size="lg" className="w-full">
              <Link href="/checkout">Proceed to checkout</Link>
            </Button>
          )}
          <Button asChild variant="ghost" className="w-full">
            <Link href="/products">Continue shopping</Link>
          </Button>
        </aside>
      </div>
    </div>
  );
}
