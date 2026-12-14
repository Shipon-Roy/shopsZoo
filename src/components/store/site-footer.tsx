import Link from "next/link";

import { APP_NAME } from "@/config/constants";

// Evaluated once at build time — a stable value during prerendering.
const COPYRIGHT_YEAR = new Date().getFullYear();

/** Static storefront footer — no data reads, always part of the shell. */
export function SiteFooter() {
  return (
    <footer className="mt-16 border-t bg-muted/40 print:hidden">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <p className="text-lg font-extrabold tracking-tight">
            {APP_NAME}
            <span className="text-primary">.</span>
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Fashion, electronics, home essentials and more — one catalogue,
            one checkout.
          </p>
        </div>

        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link href="/products" className="text-muted-foreground hover:text-foreground">
            All products
          </Link>
          <Link href="/products?featured=true" className="text-muted-foreground hover:text-foreground">
            Featured
          </Link>
          <Link href="/login" className="text-muted-foreground hover:text-foreground">
            Sign in
          </Link>
          <Link href="/register" className="text-muted-foreground hover:text-foreground">
            Create account
          </Link>
        </nav>
      </div>

      <div className="border-t">
        <p className="mx-auto max-w-7xl px-4 py-4 text-xs text-muted-foreground">
          © {COPYRIGHT_YEAR} {APP_NAME}. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
