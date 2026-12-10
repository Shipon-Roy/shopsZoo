"use client";

import { useState } from "react";
import axios from "axios";
import { Check, Heart, Loader2, Minus, Plus, ShoppingCart } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { CART_LIMITS } from "@/config/constants";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

/**
 * Quantity stepper + Add to cart / Add to wishlist buttons on the
 * product page.
 *
 * Every mutation goes through the API (server clamps, validates and
 * prices — the client never sends money) and `router.refresh()` then
 * re-renders the server components, so the header badge and any open
 * cart view pick the change up without a full reload.
 */
export function PurchaseActions({
  product,
}: {
  product: { id: string; name: string; slug: string; stock: number };
}) {
  const router = useRouter();
  const maxQty = Math.min(product.stock, CART_LIMITS.MAX_QTY);
  const outOfStock = product.stock === 0;

  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState<"cart" | "wishlist" | null>(null);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);

  const effectiveQty = Math.min(Math.max(qty, 1), Math.max(maxQty, 1));

  async function addToCart() {
    setBusy("cart");
    setMessage(null);
    setNeedsSignIn(false);
    try {
      await api.post("/cart", { product: product.id, qty: effectiveQty });
      setMessage({
        kind: "success",
        text: `Added ${effectiveQty} × ${product.name} to your cart.`,
      });
      router.refresh(); // header badge + any cart view
    } catch (error) {
      setMessage({ kind: "error", text: getApiErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  async function addToWishlist() {
    setBusy("wishlist");
    setMessage(null);
    setNeedsSignIn(false);
    try {
      await api.post("/wishlist", { product: product.id });
      setMessage({ kind: "success", text: "Saved to your wishlist." });
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      setMessage({ kind: "error", text: getApiErrorMessage(error) });
      if (status === 401) setNeedsSignIn(true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      {outOfStock ? (
        <div
          role="status"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
        >
          Out of stock — this item cannot be ordered right now.
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center rounded-md border" role="group" aria-label="Quantity">
            <button
              type="button"
              aria-label="Decrease quantity"
              disabled={busy !== null || effectiveQty <= 1}
              onClick={() => setQty((current) => Math.max(1, current - 1))}
              className="flex h-10 w-10 items-center justify-center text-muted-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Minus className="size-4" aria-hidden="true" />
            </button>
            <span
              className="w-10 text-center text-sm font-medium tabular-nums"
              aria-live="polite"
            >
              {effectiveQty}
            </span>
            <button
              type="button"
              aria-label="Increase quantity"
              disabled={busy !== null || effectiveQty >= maxQty}
              onClick={() => setQty((current) => Math.min(maxQty, current + 1))}
              className="flex h-10 w-10 items-center justify-center text-muted-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus className="size-4" aria-hidden="true" />
            </button>
          </div>
          {effectiveQty >= maxQty ? (
            <span className="text-xs text-muted-foreground">
              {maxQty} max (stock: {product.stock})
            </span>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="lg"
          disabled={outOfStock || busy !== null}
          onClick={addToCart}
        >
          {busy === "cart" ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <ShoppingCart className="size-4" data-slot="icon" />
          )}
          {busy === "cart" ? "Adding…" : "Add to cart"}
        </Button>

        <Button
          type="button"
          size="lg"
          variant="outline"
          disabled={busy !== null}
          onClick={addToWishlist}
        >
          {busy === "wishlist" ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <Heart className="size-4" data-slot="icon" />
          )}
          {busy === "wishlist" ? "Saving…" : "Add to wishlist"}
        </Button>
      </div>

      {message ? (
        <div
          role={message.kind === "error" ? "alert" : "status"}
          className={`flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm ${
            message.kind === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/30 bg-emerald-600/10 text-emerald-700 dark:text-emerald-400"
          }`}
        >
          {message.kind === "success" ? (
            <Check className="size-4 shrink-0" aria-hidden="true" />
          ) : null}
          <span>{message.text}</span>
          {message.kind === "success" ? (
            <Link href="/cart" className="font-medium underline underline-offset-4">
              View cart
            </Link>
          ) : null}
          {needsSignIn ? (
            <Link
              href={`/login?next=/products/${product.slug}`}
              className="font-medium underline underline-offset-4"
            >
              Sign in
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
