import type { ReactNode } from "react";
import { Suspense } from "react";

import { SiteFooter, SiteFooterFallback } from "@/components/store/site-footer";
import { SiteHeader } from "@/components/store/site-header";
import { StoreAnnouncement } from "@/components/store/store-announcement";

/**
 * Storefront shell. The header/footer shells are synchronous static markup;
 * their data-reading children (brand/settings, session, categories) stream
 * in behind Suspense boundaries.
 */
export default function StoreLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <Suspense fallback={null}>
        <StoreAnnouncement />
      </Suspense>
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <Suspense fallback={<SiteFooterFallback />}>
        <SiteFooter />
      </Suspense>
    </div>
  );
}
