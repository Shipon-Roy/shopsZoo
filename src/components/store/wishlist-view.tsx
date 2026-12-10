"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Heart, Loader2, ShoppingCart, Trash2 } from "lucide-react";

import { Price } from "@/components/store/price";
import { StockBadge } from "@/components/store/stock-badge";
import { Button } from "@/components/ui/button";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";
import type { WishlistItemView } from "@/services/wishlist.service";

/**
 * Wishlist grid: move-to-cart and remove, both confirmed by the server
 * before the view re-renders (`router.refresh()`), never optimistically.
 */
export function WishlistView({ items }: { items: WishlistItemView[] }) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function mutate(id: string, run: () => Promise<unknown>, done: string): Promise<void> {
    setPendingId(id);
    setError(null);
    setNotice(null);
    try {
      await run();
      setNotice(done);
      router.refresh();
    } catch (caught) {
      setError(getApiErrorMessage(caught));
    } finally {
      setPendingId(null);
    }
  }

  const addToCart = (item: WishlistItemView) =>
    mutate(
      item.id,
      () => api.post("/cart", { product: item.product, qty: 1 }),
      `Added ${item.name} to your cart.`,
    );

  const remove = (item: WishlistItemView) =>
    mutate(item.id, () => api.delete(`/wishlist/${item.product}`), "Removed from wishlist.");

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed px-6 py-16 text-center">
        <Heart className="size-10 text-muted-foreground" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-lg font-semibold">Your wishlist is empty</p>
          <p className="text-sm text-muted-foreground">
            Tap the heart on any product to save it for later.
          </p>
        </div>
        <Button asChild>
          <Link href="/products">Browse products</Link>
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
      {notice ? (
        <div
          role="status"
          className="rounded-md border border-emerald-600/30 bg-emerald-600/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400"
        >
          {notice}
        </div>
      ) : null}

      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => {
          const busy = pendingId === item.id;
          const href = `/products/${item.slug}`;

          return (
            <li
              key={item.id}
              className={`flex flex-col gap-3 rounded-lg border p-3 ${
                item.available ? "" : "bg-muted/40 opacity-75"
              }`}
            >
              <div className="relative aspect-square overflow-hidden rounded-md bg-muted">
                {item.image ? (
                  <Link href={href} tabIndex={-1} aria-hidden="true">
                    <Image
                      src={item.image.url}
                      alt={item.image.alt}
                      fill
                      sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                      className="object-cover"
                    />
                  </Link>
                ) : (
                  <div className="flex h-full items-center justify-center text-muted-foreground">
                    <Heart className="size-8" aria-hidden="true" />
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <p className="line-clamp-2 text-sm font-medium">
                  <Link href={href} className="hover:underline">
                    {item.name}
                  </Link>
                </p>
                <Price price={item.price} compareAtPrice={item.compareAtPrice} />
                {item.available ? (
                  <StockBadge stock={item.stock} />
                ) : (
                  <span className="text-xs font-medium text-destructive">
                    No longer available
                  </span>
                )}
              </div>

              <div className="mt-auto flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  className="flex-1"
                  disabled={!item.available || busy}
                  onClick={() => addToCart(item)}
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" data-slot="icon" />
                  ) : (
                    <ShoppingCart className="size-4" data-slot="icon" />
                  )}
                  Add to cart
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Remove ${item.name} from wishlist`}
                  disabled={busy}
                  onClick={() => remove(item)}
                >
                  <Trash2 className="size-4" data-slot="icon" />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
