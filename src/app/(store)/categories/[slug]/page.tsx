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
import {
  listBrands,
  listCategories,
  getCategoryPage,
  getCategorySubtreeIds,
} from "@/services/catalog.service";
import { listProducts } from "@/services/products.service";

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** One category read (with its children) shared by metadata and the body. */
const getCategory = cache(getCategoryPage);

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const page = await getCategory(slug);

  if (!page) return { title: "Category not found" };

  const { category, children } = page;
  const suffix =
    children.length > 0
      ? ` — including ${children.length} subcategor${children.length === 1 ? "y" : "ies"}`
      : "";

  return {
    title: category.name,
    description:
      category.description ??
      `Shop ${category.name} products at ShopsZoo${suffix}`,
  };
}

/**
 * `/categories/[slug]` — a filtered product listing scoped to the route
 * slug (the slug wins over any stray `?category=` in the URL). The page
 * lists the category's *whole subtree* (Phase 13): direct children are
 * offered as chips above the grid, and every descendant's products are
 * included in the results. Awaiting `params`/`searchParams` defers the
 * page to request time.
 */
export default async function CategoryPage({ params, searchParams }: PageProps) {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const page = await getCategory(slug);

  if (!page) notFound();
  const { category, children } = page;

  const rawParams = flattenSearchParams(raw);
  // The route slug is the category filter — don't propagate a stray one.
  delete rawParams.category;

  // The route slug is the category filter; hand-edited query params fall
  // back to defaults rather than erroring.
  const parsed = parseProductQuery({ ...raw, category: slug });
  const query = parsed.success
    ? parsed.data
    : { ...defaultProductQuery(), category: slug };

  // Subtree ids: the category itself plus every active descendant (BFS
  // over `parent` links, with a visited set — depth is unlimited).
  const subtreeIds = await getCategorySubtreeIds(category.id);

  const [listing, categories, brands] = await Promise.all([
    listProducts(query, { categoryIds: subtreeIds }),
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
            {children.length > 0 ? (
              <ul className="flex flex-wrap gap-2 pt-1" aria-label="Sub-categories">
                {children.map((child) => (
                  <li key={child.id}>
                    <Link
                      href={`/categories/${child.slug}`}
                      className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      {child.imageUrl ? (
                        // Cover image from a dynamic MongoDB-backed API
                        // path; next/image would need a remote pattern.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={child.imageUrl}
                          alt=""
                          width={16}
                          height={16}
                          className="size-4 rounded-full border object-cover"
                        />
                      ) : null}
                      {child.name}
                      <span className="tabular-nums text-muted-foreground/70">
                        {child.productCount ?? 0}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        }
      />
    </div>
  );
}
