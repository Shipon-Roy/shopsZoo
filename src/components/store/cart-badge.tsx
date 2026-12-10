import { ShoppingCart } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { cookies } from "next/headers";

import { GUEST_COOKIE, parseGuestCookie } from "@/lib/cart/cookie";
import { getCart, resolveCartContext } from "@/services/cart.service";

/**
 * Live cart count in the header.
 *
 * Runs at request time (`connection()` + the `sz_guest` cookie), so it
 * must stay behind the header's <Suspense> boundary: the static shell
 * renders a placeholder and the badge streams in. Guests without a
 * cookie short-circuit to an empty view — no database round trip.
 */
export async function CartBadge() {
  await connection();

  const cookieStore = await cookies();
  const guestKey = parseGuestCookie(cookieStore.get(GUEST_COOKIE)?.value);

  const context = await resolveCartContext({ guestKey, mint: false });
  const cart = await getCart(context);

  const count = cart.totalQty;

  return (
    <Link
      href="/cart"
      aria-label={count > 0 ? `Shopping cart, ${count} items` : "Shopping cart"}
      className="relative inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
    >
      <ShoppingCart className="size-5" data-slot="icon" aria-hidden="true" />
      {count > 0 ? (
        <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium tabular-nums text-primary-foreground">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
