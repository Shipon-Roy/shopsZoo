import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";

import { CartView } from "@/components/store/cart-view";
import { PageSkeleton } from "@/components/store/skeletons";
import { GUEST_COOKIE, parseGuestCookie } from "@/lib/cart/cookie";
import { getCart, resolveCartContext } from "@/services/cart.service";

export const metadata: Metadata = {
  title: "Shopping cart",
  description: "Review the items in your ShopsZoo shopping cart",
};

/**
 * `/cart` — hydrated cart for the signed-in user or the `sz_guest`
 * cookie visitor.
 *
 * The page shell (heading) is static; the data section streams in
 * behind <Suspense> with `connection()` + `cookies()`, keeping the
 * database read out of `next build` (Cache Components).
 */
export default function CartPage() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-bold tracking-tight">Shopping cart</h1>
      <Suspense fallback={<PageSkeleton />}>
        <CartSection />
      </Suspense>
    </div>
  );
}

async function CartSection() {
  await connection();

  const cookieStore = await cookies();
  const guestKey = parseGuestCookie(cookieStore.get(GUEST_COOKIE)?.value);

  const context = await resolveCartContext({ guestKey, mint: false });
  const cart = await getCart(context);

  return <CartView cart={cart} />;
}
