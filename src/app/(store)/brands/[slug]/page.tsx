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
import { getBrandBySlug, listBrands, listCategories } from "@/services/catalog.service";
import { listProducts } from "@/services/products.service";

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** One brand read shared by `generateMetadata` and the page body. */
const getBrand = cache(getBrandBySlug);

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const brand = await getBrand(slug);

  if (!brand) return { title: "Brand not found" };

  return {
    title: brand.name,
    description: `Shop ${brand.name} products at ShopsZoo`,
  };
}

/**
 * `/brands/[slug]` — a filtered product listing scoped to the route slug.
 * Awaiting `params`/`searchParams` defers the page to request time.
 */
export default async function BrandPage({ params, searchParams }: PageProps) {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const brand = await getBrand(slug);

  if (!brand) notFound();

  const rawParams = flattenSearchParams(raw);
  // The route slug is the brand filter — don't propagate a stray one.
  delete rawParams.brand;

  const parsed = parseProductQuery({ ...raw, brand: slug });
  const query = parsed.success
    ? parsed.data
    : { ...defaultProductQuery(), brand: slug };

  const [listing, categories, brands] = await Promise.all([
    listProducts(query),
    listCategories({ withCounts: true }),
    listBrands({ withCounts: true }),
  ]);

  const basePath = `/brands/${slug}`;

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
        hideFields={["brand"]}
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
                  {brand.name}
                </li>
              </ol>
            </nav>
            <div className="flex items-center gap-3">
              {brand.imageUrl ? (
                // Logo comes from a dynamic MongoDB-backed API path;
                // next/image would need a remote pattern we do not have.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={brand.imageUrl}
                  alt={`${brand.name} logo`}
                  width={40}
                  height={40}
                  className="size-10 rounded-md border bg-muted object-contain"
                />
              ) : null}
              <h1 className="text-2xl font-bold tracking-tight">{brand.name}</h1>
            </div>
            <p className="text-sm text-muted-foreground">
              Every {brand.name} product in the catalogue.
            </p>
          </div>
        }
      />
    </div>
  );
}
