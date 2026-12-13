import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, cache } from "react";

import { Price } from "@/components/store/price";
import { ProductGallery } from "@/components/store/product-gallery";
import { ProductGrid } from "@/components/store/product-grid";
import { PurchaseActions } from "@/components/store/purchase-actions";
import { RatingStars } from "@/components/store/rating-stars";
import { ReviewsSection } from "@/components/store/reviews-section";
import { ReviewsSkeleton } from "@/components/store/skeletons";
import { StockBadge } from "@/components/store/stock-badge";
import { seoDescriptionFor, seoTitleFor } from "@/lib/catalog/seo";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseReviewsQuery } from "@/lib/validations/review.schema";
import { getProductBySlug, getRelatedProducts } from "@/services/products.service";

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * `generateMetadata` and the page share one deduplicated product read via
 * React `cache()`. Awaiting `params` defers both to request time, so the
 * database is never touched during `next build`.
 */
const getProduct = cache(getProductBySlug);

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProduct(slug);

  if (!product) return { title: "Product not found" };

  // Phase 13: per-product SEO overrides win over name/description.
  const title = seoTitleFor(product.seo, product.name);
  const description = seoDescriptionFor(product.seo, product.description);

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      ...(product.image
        ? {
            images: [
              {
                url: product.image.url,
                width: product.image.width,
                height: product.image.height,
                alt: product.image.alt,
              },
            ],
          }
        : {}),
    },
  };
}

const SITE_URL = process.env.NEXTAUTH_URL ?? "http://localhost:3000";

export default async function ProductPage({ params, searchParams }: PageProps) {
  const [{ slug }, rawSearch] = await Promise.all([params, searchParams]);
  const product = await getProduct(slug);

  if (!product) notFound();

  // The review list sort/page live in the URL; bad values fall back to
  // defaults (the address bar is user-editable, never an error).
  const reviewQuery = parseReviewsQuery(flattenSearchParams(rawSearch));

  const related = product.category
    ? await getRelatedProducts(product.id, product.category.id, 4)
    : [];

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description,
    sku: product.sku,
    image: product.images.map((image) => image.url),
    url: new URL(`/products/${product.slug}`, SITE_URL).toString(),
    ...(product.brand
      ? { brand: { "@type": "Brand", name: product.brand.name } }
      : {}),
    ...(product.category ? { category: product.category.name } : {}),
    ...(product.rating.count > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: product.rating.average,
            reviewCount: product.rating.count,
          },
        }
      : {}),
    offers: {
      "@type": "Offer",
      priceCurrency: "BDT",
      price: product.price,
      url: new URL(`/products/${product.slug}`, SITE_URL).toString(),
      availability:
        product.stock > 0
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
    },
  };

  const breadcrumbs = [
    { label: "Home", href: "/" },
    { label: "Products", href: "/products" },
    ...(product.category
      ? [
          {
            label: product.category.name,
            href: `/categories/${product.category.slug}`,
          },
        ]
      : []),
    { label: product.name },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-12 px-4 py-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          // Scrub "<" so product text can never break out of the script tag.
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />

      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {breadcrumbs.map((crumb, index) => (
            <li key={crumb.label} className="flex items-center gap-2">
              {index > 0 ? <span aria-hidden="true">/</span> : null}
              {crumb.href ? (
                <Link href={crumb.href} className="hover:text-foreground hover:underline">
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current="page" className="max-w-60 truncate text-foreground">
                  {crumb.label}
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>

      <div className="grid gap-8 lg:grid-cols-2">
        <ProductGallery images={product.images} productName={product.name} />

        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            {product.brand ? (
              <Link
                href={`/brands/${product.brand.slug}`}
                className="flex items-center gap-1.5 font-medium text-foreground underline-offset-4 hover:underline"
              >
                {product.brand.imageUrl ? (
                  // Brand logos come from a dynamic MongoDB-backed API
                  // path; next/image would need a remote pattern.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={product.brand.imageUrl}
                    alt=""
                    width={20}
                    height={20}
                    className="size-5 rounded border bg-muted object-contain"
                  />
                ) : null}
                {product.brand.name}
              </Link>
            ) : null}
            {product.category ? (
              <Link
                href={`/categories/${product.category.slug}`}
                className="hover:text-foreground hover:underline"
              >
                {product.category.name}
              </Link>
            ) : null}
          </div>

          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {product.name}
          </h1>

          <RatingStars
            average={product.rating.average}
            count={product.rating.count}
          />

          {/* With options the price/stock follow the selected chip, so
              PurchaseActions renders them there instead of here. */}
          {product.variants.length === 0 ? (
            <div className="flex flex-wrap items-center gap-4">
              <Price
                price={product.price}
                compareAtPrice={product.compareAtPrice}
                className="text-2xl"
              />
              <StockBadge
                stock={product.stock}
                threshold={product.lowStockThreshold}
              />
            </div>
          ) : null}

          {product.sku ? (
            <p className="text-xs text-muted-foreground">SKU: {product.sku}</p>
          ) : null}

          <PurchaseActions
            product={{
              id: product.id,
              name: product.name,
              slug: product.slug,
              stock: product.stock,
              price: product.price,
              compareAtPrice: product.compareAtPrice,
              lowStockThreshold: product.lowStockThreshold,
            }}
            variants={product.variants}
          />

          <p className="text-sm leading-relaxed text-muted-foreground">
            {product.description}
          </p>

          {product.tags.length > 0 ? (
            <ul className="flex flex-wrap gap-2" aria-label="Tags">
              {product.tags.map((tag) => (
                <li
                  key={tag}
                  className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground"
                >
                  {tag}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      <Suspense fallback={<ReviewsSkeleton />}>
        <ReviewsSection
          product={{
            id: product.id,
            slug: product.slug,
            rating: product.rating,
          }}
          query={reviewQuery}
        />
      </Suspense>

      {related.length > 0 ? (
        <section className="space-y-4" aria-labelledby="related-heading">
          <h2 id="related-heading" className="text-xl font-bold tracking-tight">
            Related products
          </h2>
          <ProductGrid products={related} />
        </section>
      ) : null}
    </div>
  );
}
