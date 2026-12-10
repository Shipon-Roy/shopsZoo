import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";

import { PageSkeleton } from "@/components/store/skeletons";
import { SignInPrompt } from "@/components/store/sign-in-prompt";
import { WishlistView } from "@/components/store/wishlist-view";
import { getSessionUser } from "@/lib/auth/session";
import { listWishlist } from "@/services/wishlist.service";

export const metadata: Metadata = {
  title: "Wishlist",
  description: "Products you saved for later on ShopsZoo",
};

/**
 * `/wishlist` — signed-in customers only (the API answers 401 for
 * guests; the page shows a friendly sign-in prompt instead).
 * Data reads stream behind <Suspense> + `connection()`.
 */
export default function WishlistPage() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-bold tracking-tight">Your wishlist</h1>
      <Suspense fallback={<PageSkeleton />}>
        <WishlistSection />
      </Suspense>
    </div>
  );
}

async function WishlistSection() {
  await connection();

  const user = await getSessionUser();
  if (!user) {
    return <SignInPrompt title="your wishlist" next="/wishlist" />;
  }

  const wishlist = await listWishlist(user.id);

  return <WishlistView items={wishlist.items} />;
}
