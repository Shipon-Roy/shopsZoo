import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { ProductListing } from "@/components/store/product-listing";
import { flattenSearchParams } from "@/lib/utils/query";
import {
  defaultProductQuery,
  parseProductQuery,
} from "@/lib/validations/catalog.schema";
import { listBrands, listCategories, getCategoryBySlug } from "@/services/catalog.service";
import { listProducts } from "@/services/products.service";

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** One category read shared by `generateMetadata` and the page body. */
const getCategory = cache(getCategoryBySlug);

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const category = await getCategory(slug);

  if (!category) return { title: "Category not found" };

  return {
    title: category.name,
    description:
      category.description ?? `Shop ${category.name} products at ShopsZoo`,
  };
}

/**
 * `/categories/[slug]` — a filtered product listing scoped to the route
 * slug (the slug wins over any stray `?category=` in the URL). Awaiting
 * `params`/`searchParams` defers the page to request time.
 */
export default async function CategoryPage({ params, searchParams }: PageProps) {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const category = await getCategory(slug);

  if (!category) notFound();

  const rawParams = flattenSearchParams(raw);
  // The route slug is the category filter — don't propagate a stray one.
  delete rawParams.category;

  // The route slug is the category filter; hand-edited query params fall
  // back to defaults rather than erroring.
  const parsed = parseProductQuery({ ...raw, category: slug });
  const query = parsed.success
    ? parsed.data
    : { ...defaultProductQuery(), category: slug };

  const [listing, categories, brands] = await Promise.all([
    listProducts(query),
    listCategories({ withCounts: true }),
    listBrands({ withCounts: true }),
  ]);

  const basePath = `/categories/${slug}`;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <ProductListing
        basePath={basePath}
        query={query}
        rawParams={rawParams}
        categories={categories}
        brands={brands}
        items={listing.items}
        meta={listing.meta}
        hideFields={["category"]}
        header={
          <div className="space-y-2">
            <nav aria-label="Breadcrumb">
              <ol className="flex items-center gap-2 text-sm text-muted-foreground">
                <li>
                  <Link href="/" className="hover:text-foreground hover:underline">
                    Home
                  </Link>
                </li>
                <li aria-hidden="true">/</li>
                <li aria-current="page" className="text-foreground">
                  {category.name}
                </li>
              </ol>
            </nav>
            <h1 className="text-2xl font-bold tracking-tight">{category.name}</h1>
            {category.description ? (
              <p className="max-w-2xl text-sm text-muted-foreground">
                {category.description}
              </p>
            ) : null}
          </div>
        }
      />
    </div>
  );
}
