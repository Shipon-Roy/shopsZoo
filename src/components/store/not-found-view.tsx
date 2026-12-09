import Link from "next/link";

/**
 * Shared 404 content used by the root `not-found.tsx` (unmatched URLs) and
 * the `(store)` group's `not-found.tsx` (`notFound()` thrown by storefront
 * pages).
 */
export function NotFoundView() {
  return (
    <div className="mx-auto flex max-w-7xl flex-col items-center justify-center gap-4 px-4 py-24 text-center">
      <p className="text-5xl font-extrabold tracking-tight">404</p>
      <h1 className="text-xl font-bold tracking-tight">Page not found</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        The product, category or page you are looking for does not exist or is
        no longer available.
      </p>
      <div className="flex gap-3">
        <Link
          href="/products"
          className="inline-flex h-10 items-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          Browse all products
        </Link>
        <Link
          href="/"
          className="inline-flex h-10 items-center rounded-md border px-5 text-sm font-medium transition-colors hover:bg-muted"
        >
          Back to home
        </Link>
      </div>
    </div>
  );
}
