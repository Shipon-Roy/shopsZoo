import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ListProductsQuery } from "@/lib/validations/catalog.schema";
import type { BrandDTO, CategoryDTO } from "@/services/catalog.service";

/**
 * Facet filters for the product listing.
 *
 * A native GET form: the browser serialises only filled fields, empty strings
 * are dropped by `parseProductQuery`, and filtering works without client JS.
 * `category`/`brand` are hidden on their own pages because the route slug is
 * the source of truth there.
 */
export function FilterForm({
  basePath,
  query,
  categories,
  brands,
  hideFields = [],
}: {
  basePath: string;
  query: ListProductsQuery;
  categories: CategoryDTO[];
  brands: BrandDTO[];
  hideFields?: Array<"category" | "brand">;
}) {
  const ratingOptions = [
    { value: "", label: "Any rating" },
    { value: "4", label: "4★ and up" },
    { value: "3", label: "3★ and up" },
    { value: "2", label: "2★ and up" },
  ];

  return (
    <form
      action={basePath}
      method="get"
      className="space-y-4 rounded-lg border p-4"
      aria-label="Filter products"
    >
      {/* Preserve the active sort across a filter change. */}
      <input type="hidden" name="sort" value={query.sort} />

      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <SlidersHorizontal className="size-4" aria-hidden="true" />
          Filters
        </h2>
        <Link
          href={basePath}
          className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Clear all
        </Link>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="filter-q" className="text-xs text-muted-foreground">
          Search
        </Label>
        <Input
          id="filter-q"
          type="search"
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="e.g. phone"
          className="h-9"
        />
      </div>

      {!hideFields.includes("category") ? (
        <div className="space-y-1.5">
          <Label htmlFor="filter-category" className="text-xs text-muted-foreground">
            Category
          </Label>
          <select
            id="filter-category"
            name="category"
            defaultValue={query.category ?? ""}
            className="h-9 w-full rounded-md border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.slug}>
                {category.name}
                {category.productCount !== undefined
                  ? ` (${category.productCount})`
                  : ""}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {!hideFields.includes("brand") ? (
        <div className="space-y-1.5">
          <Label htmlFor="filter-brand" className="text-xs text-muted-foreground">
            Brand
          </Label>
          <select
            id="filter-brand"
            name="brand"
            defaultValue={query.brand ?? ""}
            className="h-9 w-full rounded-md border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <option value="">All brands</option>
            {brands.map((brand) => (
              <option key={brand.id} value={brand.slug}>
                {brand.name}
                {brand.productCount !== undefined ? ` (${brand.productCount})` : ""}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <fieldset className="space-y-1.5">
        <legend className="text-xs text-muted-foreground">Price</legend>
        <div className="flex items-center gap-2">
          <Input
            type="number"
            name="minPrice"
            inputMode="numeric"
            min={0}
            placeholder="Min"
            defaultValue={query.minPrice ?? ""}
            aria-label="Minimum price"
            className="h-9"
          />
          <span className="text-muted-foreground">–</span>
          <Input
            type="number"
            name="maxPrice"
            inputMode="numeric"
            min={0}
            placeholder="Max"
            defaultValue={query.maxPrice ?? ""}
            aria-label="Maximum price"
            className="h-9"
          />
        </div>
      </fieldset>

      <div className="space-y-1.5">
        <Label htmlFor="filter-rating" className="text-xs text-muted-foreground">
          Rating
        </Label>
        <select
          id="filter-rating"
          name="minRating"
          defaultValue={query.minRating !== undefined ? String(query.minRating) : ""}
          className="h-9 w-full rounded-md border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {ratingOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-2">
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="inStock"
            value="true"
            defaultChecked={query.inStock === "true"}
            className="size-4 rounded border-input accent-primary"
          />
          In stock only
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="featured"
            value="true"
            defaultChecked={query.featured === "true"}
            className="size-4 rounded border-input accent-primary"
          />
          Featured only
        </label>
      </div>

      <Button type="submit" className="w-full" size="sm">
        Apply filters
      </Button>
    </form>
  );
}
