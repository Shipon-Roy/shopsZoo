import Link from "next/link";
import { Suspense } from "react";

import { AccountArea } from "@/components/store/account-area";
import { CartBadge } from "@/components/store/cart-badge";
import { CategoryNav } from "@/components/store/category-nav";
import { SearchForm } from "@/components/store/search-form";
import { SiteBrand } from "@/components/store/site-brand";
import { APP_NAME } from "@/config/constants";

/**
 * Storefront header.
 *
 * Kept a synchronous server component so it is part of every page's static
 * shell; the two data-reading children (session + categories) stream in
 * behind their own <Suspense> boundaries (Cache Components).
 */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 print:hidden">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:gap-6">
        <Link
          href="/"
          className="shrink-0 text-lg font-extrabold tracking-tight sm:text-xl"
        >
          <Suspense
            fallback={
              <>
                {APP_NAME}
                <span className="text-primary">.</span>
              </>
            }
          >
            <SiteBrand />
          </Suspense>
        </Link>

        <SearchForm />

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Suspense
            fallback={
              <div
                className="h-9 w-9 animate-pulse rounded-md bg-muted"
                aria-hidden="true"
              />
            }
          >
            <CartBadge />
          </Suspense>
          <Suspense
            fallback={
              <div
                className="h-8 w-28 animate-pulse rounded-md bg-muted"
                aria-hidden="true"
              />
            }
          >
            <AccountArea />
          </Suspense>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4">
        <Suspense
          fallback={
            <nav
              className="flex gap-4 py-2 text-sm"
              aria-label="Categories"
              aria-busy="true"
            >
              {Array.from({ length: 6 }, (_, index) => (
                <span
                  key={index}
                  className="h-4 w-16 animate-pulse rounded bg-muted"
                />
              ))}
            </nav>
          }
        >
          <CategoryNav />
        </Suspense>
      </div>
    </header>
  );
}
