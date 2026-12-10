import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";

import { CheckoutForm } from "@/components/store/checkout-form";
import { PageSkeleton } from "@/components/store/skeletons";
import { SignInPrompt } from "@/components/store/sign-in-prompt";
import { GUEST_COOKIE, parseGuestCookie } from "@/lib/cart/cookie";
import { getSessionUser } from "@/lib/auth/session";
import { getCart, resolveCartContext } from "@/services/cart.service";

export const metadata: Metadata = {
  title: "Checkout",
  description: "Place your ShopsZoo order (cash on delivery)",
};

/**
 * `/checkout` — requires an account; guests get a sign-in prompt that
 * returns here (`?next=/checkout`). Totals shown are the server's, and
 * the order API recomputes them again — the form never sends money.
 */
export default function CheckoutPage() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-bold tracking-tight">Checkout</h1>
      <Suspense fallback={<PageSkeleton />}>
        <CheckoutSection />
      </Suspense>
    </div>
  );
}

async function CheckoutSection() {
  await connection();

  const user = await getSessionUser();
  if (!user) {
    return (
      <SignInPrompt
        title="checkout"
        next="/checkout"
        description="Sign in to place your order — your cart will be waiting."
      />
    );
  }

  const cookieStore = await cookies();
  const guestKey = parseGuestCookie(cookieStore.get(GUEST_COOKIE)?.value);

  const context = await resolveCartContext({ guestKey, mint: false });
  const cart = await getCart(context);

  if (cart.items.length === 0) redirect("/cart");

  return <CheckoutForm cart={cart} customer={{ name: user.name, email: user.email }} />;
}
