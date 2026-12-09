import { ProductListing } from "@/components/store/product-listing";
import { parseProductQuery, defaultProductQuery } from "@/lib/validations/catalog.schema";
import { flattenSearchParams } from "@/lib/utils/query";
import { listBrands, listCategories } from "@/services/catalog.service";
import { listProducts } from "@/services/products.service";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * `/products` — the full catalogue with filters, sort and pagination.
 *
 * Awaiting `searchParams` defers this page to request time (Cache
 * Components), so the database reads below never run during `next build`.
 * Unparseable params fall back to defaults instead of erroring, because the
 * URL is user-editable.
 */
export default async function ProductsPage({ searchParams }: PageProps) {
  const raw = await searchParams;
  const rawParams = flattenSearchParams(raw);

  const parsed = parseProductQuery(raw);
  const query = parsed.success ? parsed.data : defaultProductQuery();

  const [listing, categories, brands] = await Promise.all([
    listProducts(query),
    listCategories({ withCounts: true }),
    listBrands({ withCounts: true }),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <ProductListing
        basePath="/products"
        query={query}
        rawParams={rawParams}
        categories={categories}
        brands={brands}
        items={listing.items}
        meta={listing.meta}
        header={
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight">
              {query.q ? `Results for “${query.q}”` : "All products"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {listing.meta.total} product{listing.meta.total === 1 ? "" : "s"}{" "}
              match the current view.
            </p>
          </div>
        }
      />
    </div>
  );
}
