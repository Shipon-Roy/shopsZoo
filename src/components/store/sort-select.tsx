"use client";

import { useRouter } from "next/navigation";
import { ArrowUpDown } from "lucide-react";

import { PRODUCT_SORT_OPTIONS, type ProductSort } from "@/config/constants";
import { buildQueryString } from "@/lib/utils/query";

const SORT_LABELS: Record<ProductSort, string> = {
  newest: "Newest first",
  price_asc: "Price: low to high",
  price_desc: "Price: high to low",
  popular: "Most popular",
};

/**
 * Sort dropdown for listing pages.
 *
 * Receives the current query as a prop (instead of reading
 * `useSearchParams`) so it needs no extra Suspense boundary; changing the
 * sort keeps every active filter and resets to page 1.
 */
export function SortSelect({
  value,
  basePath,
  currentParams,
}: {
  value: ProductSort;
  basePath: string;
  currentParams: Record<string, string>;
}) {
  const router = useRouter();

  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      <ArrowUpDown className="size-4" aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">Sort by</span>
      <select
        value={value}
        onChange={(event) => {
          const query = buildQueryString(currentParams, { sort: event.target.value });
          router.replace(`${basePath}${query}`, { scroll: false });
        }}
        className="h-9 rounded-md border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        {PRODUCT_SORT_OPTIONS.map((option) => (
          <option key={option} value={option}>
            {SORT_LABELS[option]}
          </option>
        ))}
      </select>
    </label>
  );
}
