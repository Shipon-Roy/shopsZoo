import Link from "next/link";
import type { ReactNode } from "react";

import { FilterForm } from "@/components/store/filter-form";
import { Pagination } from "@/components/store/pagination";
import { ProductGrid } from "@/components/store/product-grid";
import { SortSelect } from "@/components/store/sort-select";
import type { ListProductsQuery } from "@/lib/validations/catalog.schema";
import type { PaginationMeta } from "@/types/api";
import type { BrandDTO, CategoryDTO } from "@/services/catalog.service";
import type { ProductSummary } from "@/services/products.service";

/**
 * The listing view shared by `/products`, `/categories/[slug]` and
 * `/brands/[slug]`: facet sidebar, toolbar (count + sort), grid and pager.
 *
 * The page that renders this has already awaited `searchParams`, so every
 * database read inside happens at request time.
 */
export function ProductListing({
  basePath,
  query,
  rawParams,
  categories,
  brands,
  items,
  meta,
  hideFields = [],
  header,
}: {
  basePath: string;
  query: ListProductsQuery;
  rawParams: Record<string, string>;
  categories: CategoryDTO[];
  brands: BrandDTO[];
  items: ProductSummary[];
  meta: PaginationMeta;
  hideFields?: Array<"category" | "brand">;
  header?: ReactNode;
}) {
  return (
    <div className="space-y-6">
      {header}

      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        <aside className="lg:sticky lg:top-32 lg:self-start">
          <FilterForm
            basePath={basePath}
            query={query}
            categories={categories}
            brands={brands}
            hideFields={hideFields}
          />
        </aside>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {meta.total === 0
                ? "No products found"
                : `${meta.total} product${meta.total === 1 ? "" : "s"}${
                    query.q ? ` for “${query.q}”` : ""
                  }`}
              {meta.totalPages > 1 ? ` — page ${meta.page} of ${meta.totalPages}` : ""}
            </p>
            <SortSelect value={query.sort} basePath={basePath} currentParams={rawParams} />
          </div>

          {items.length > 0 ? (
            <ProductGrid products={items} />
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-4 py-16 text-center">
              <p className="text-sm text-muted-foreground">
                Nothing matches the current filters.
              </p>
              <Link
                href={basePath}
                className="text-sm font-medium underline-offset-4 hover:underline"
              >
                Clear filters and show everything
              </Link>
            </div>
          )}

          <Pagination basePath={basePath} currentParams={rawParams} meta={meta} />
        </div>
      </div>
    </div>
  );
}
