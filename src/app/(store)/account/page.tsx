import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";

import { AccountView } from "@/components/store/account-view";
import { PageSkeleton } from "@/components/store/skeletons";
import { SignInPrompt } from "@/components/store/sign-in-prompt";
import { getSessionUser } from "@/lib/auth/session";
import { getProfile, listAddresses } from "@/services/account.service";

export const metadata: Metadata = {
  title: "My account",
  description: "Profile, password and saved delivery addresses on ShopsZoo",
};

/**
 * `/account` — customer self-service (Phase 12): profile edit, password
 * change and the delivery address book. Guests get a sign-in prompt
 * that returns here; data streams behind <Suspense> + `connection()`.
 */
export default function AccountPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-bold tracking-tight">My account</h1>
      <Suspense fallback={<PageSkeleton />}>
        <AccountSection />
      </Suspense>
    </div>
  );
}

async function AccountSection() {
  await connection();

  const user = await getSessionUser();
  if (!user) {
    return <SignInPrompt title="your account" next="/account" />;
  }

  const [profile, addresses] = await Promise.all([
    getProfile(user.id),
    listAddresses(user.id),
  ]);

  return <AccountView profile={profile} addresses={addresses} />;
}
