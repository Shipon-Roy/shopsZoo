import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";

import { ProductGrid } from "@/components/store/product-grid";
import {
  CategoryTilesSkeleton,
  RailSkeleton,
} from "@/components/store/skeletons";
import { APP_NAME } from "@/config/constants";
import {
  getBestSellers,
  getFeaturedProducts,
  getNewArrivals,
} from "@/services/products.service";
import { listCategories } from "@/services/catalog.service";

/**
 * Storefront home page.
 *
 * Synchronous component → the hero is part of the static shell. Every
 * database read sits behind a <Suspense> boundary and awaits `connection()`,
 * so `next build` renders the shell without touching the database.
 */
export default function HomePage() {
  return (
    <div className="mx-auto max-w-7xl space-y-14 px-4 py-10">
      <Hero />

      <section className="space-y-4" aria-labelledby="featured-heading">
        <SectionHeading
          id="featured-heading"
          title="Featured"
          href="/products?featured=true"
        />
        <Suspense fallback={<RailSkeleton count={4} />}>
          <FeaturedRail />
        </Suspense>
      </section>

      {/* Phase 13: ranked by `soldCount` — products nobody has bought
          are excluded, so this rail never duplicates "New arrivals". */}
      <section className="space-y-4" aria-labelledby="bestsellers-heading">
        <SectionHeading
          id="bestsellers-heading"
          title="Best sellers"
          href="/products?sort=popular"
        />
        <Suspense fallback={<RailSkeleton count={4} />}>
          <BestSellersRail />
        </Suspense>
      </section>

      <section className="space-y-4" aria-labelledby="categories-heading">
        <SectionHeading
          id="categories-heading"
          title="Shop by category"
          href="/products"
        />
        <Suspense fallback={<CategoryTilesSkeleton />}>
          <CategoryTiles />
        </Suspense>
      </section>

      <section className="space-y-4" aria-labelledby="new-heading">
        <SectionHeading
          id="new-heading"
          title="New arrivals"
          href="/products?sort=newest"
        />
        <Suspense fallback={<RailSkeleton count={4} />}>
          <NewArrivalsRail />
        </Suspense>
      </section>
    </div>
  );
}

function Hero() {
  return (
    <section className="rounded-2xl bg-muted/60 px-6 py-12 text-center sm:py-16">
      <h1 className="mx-auto max-w-2xl text-3xl font-extrabold tracking-tight sm:text-4xl">
        Fashion, electronics, home &amp; more — all in one zoo
      </h1>
      <p className="mx-auto mt-4 max-w-xl text-muted-foreground">
        Browse the {APP_NAME} catalogue, filter by category, brand and price,
        and check live stock before you buy.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/products"
          className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          Shop all products
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
        <Link
          href="/products?featured=true"
          className="inline-flex h-10 items-center rounded-md border bg-background px-5 text-sm font-medium transition-colors hover:bg-muted"
        >
          Featured picks
        </Link>
      </div>
    </section>
  );
}

function SectionHeading({
  id,
  title,
  href,
}: {
  id: string;
  title: string;
  href: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <h2 id={id} className="text-xl font-bold tracking-tight sm:text-2xl">
        {title}
      </h2>
      <Link
        href={href}
        className="flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        View all
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Link>
    </div>
  );
}

/** Deferred home rails — `connection()` keeps DB reads out of `next build`. */
async function FeaturedRail() {
  await connection();
  const products = await getFeaturedProducts(4);

  if (products.length === 0) return <EmptyRail label="No featured products yet" />;

  return <ProductGrid products={products} className="md:grid-cols-4" />;
}

async function NewArrivalsRail() {
  await connection();
  const products = await getNewArrivals(8);

  if (products.length === 0) return <EmptyRail label="No products yet" />;

  return <ProductGrid products={products} />;
}

async function BestSellersRail() {
  await connection();
  const products = await getBestSellers(8);

  if (products.length === 0) {
    return <EmptyRail label="No sales yet — be the first to order" />;
  }

  return <ProductGrid products={products} />;
}

async function CategoryTiles() {
  await connection();
  // Top-level categories only (the nav's scope), with cover images.
  const categories = await listCategories({
    withCounts: true,
    rootOnly: true,
    withImage: true,
  });

  if (categories.length === 0) return <EmptyRail label="No categories yet" />;

  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {categories.map((category) => (
        <li key={category.id}>
          <Link
            href={`/categories/${category.slug}`}
            className="group flex h-full flex-col gap-2 rounded-lg border p-4 transition-colors hover:bg-muted"
          >
            {category.imageUrl ? (
              <span className="relative block aspect-[4/3] overflow-hidden rounded-md bg-muted">
                <Image
                  src={category.imageUrl}
                  alt=""
                  fill
                  sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                  className="object-cover transition-transform duration-300 group-hover:scale-105"
                />
              </span>
            ) : null}
            <span className="font-medium">{category.name}</span>
            <span className="text-xs text-muted-foreground">
              {category.productCount ?? 0} product
              {(category.productCount ?? 0) === 1 ? "" : "s"}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function EmptyRail({ label }: { label: string }) {
  return (
    <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
      {label}
    </p>
  );
}
