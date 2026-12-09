import { Search } from "lucide-react";

import { Input } from "@/components/ui/input";

/**
 * Header search box.
 *
 * A plain GET form: submitting navigates to `/products?q=…` with a full page
 * load, so search works even before client JS hydrates and needs no state.
 * Searching intentionally resets any active filters/sort.
 */
export function SearchForm() {
  return (
    <form
      action="/products"
      method="get"
      role="search"
      className="relative w-full max-w-md flex-1"
    >
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        name="q"
        placeholder="Search products…"
        aria-label="Search products"
        className="pr-3 pl-9"
        autoComplete="off"
      />
    </form>
  );
}
