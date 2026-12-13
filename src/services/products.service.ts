import { connectDB } from "@/lib/db";
import { buildProductFilter, buildProductSort } from "@/lib/catalog/filter";
import { normalizeSeo } from "@/lib/catalog/seo";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import { listTaxonomyImages } from "@/services/taxonomy-images.service";
import type { PaginationMeta } from "@/types/api";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Product, type ProductSchemaType } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import type { ListProductsQuery } from "@/lib/validations/catalog.schema";

import { recordProductVersion, snapshotOfProduct } from "./product-versions.service";

/**
 * Storefront read model for products.
 *
 * Every function here returns plain, serialisable DTOs (string ids, no
 * ObjectIds or Buffers) so the same result can be rendered by server
 * components, returned from API routes, and cached/serialised by React.
 *
 * Images are fetched as metadata only — the binary lives behind
 * `GET /api/images/[id]/[imageId]` and is never inlined here.
 */

export interface RelationRef {
  id: string;
  name: string;
  slug: string;
  /** Brand logo / category cover URL, when one exists (Phase 13). */
  imageUrl?: string;
}

export interface ProductImageDTO {
  id: string;
  /** Public URL served by the image route. */
  url: string;
  alt: string;
  width: number;
  height: number;
}

export interface ProductSummary {
  id: string;
  name: string;
  slug: string;
  price: number;
  compareAtPrice?: number;
  stock: number;
  isFeatured: boolean;
  rating: { average: number; count: number };
  soldCount: number;
  category: RelationRef | null;
  brand: RelationRef | null;
  /** Primary image (lowest sortOrder), when the product has any. */
  image: ProductImageDTO | null;
  createdAt: Date;
}

export interface ProductDetail extends ProductSummary {
  description: string;
  tags: string[];
  sku?: string;
  images: ProductImageDTO[];
  /**
   * Sellable options (Phase 13) in display order; empty = single-SKU.
   * Only *active* options are ever sellable — the storefront filters,
   * the dashboard sees the full list through `product-admin.service`.
   */
  variants: ProductVariantDTO[];
  /** SEO overrides for `generateMetadata()`; absent = name/description. */
  seo?: { title?: string; description?: string };
  /** "Only N left" trigger used by the stock badge (Phase 13). */
  lowStockThreshold: number;
}

/** One variant as the storefront renders it (chip, cart line, invoice). */
export interface ProductVariantDTO {
  id: string;
  label: string;
  price: number;
  compareAtPrice?: number;
  stock: number;
  /** Always `true` here — inactive options never leave `product-admin`. */
  isActive: boolean;
}

interface Relations {
  categories: Map<string, RelationRef>;
  brands: Map<string, RelationRef>;
  imagesByProduct: Map<string, ProductImageDTO[]>;
}

/** Maps image metadata to its public DTO (URL built by the shared route). */
export function toImageDTO(image: {
  _id: { toString(): string };
  product: { toString(): string };
  alt: string;
  width: number;
  height: number;
}): ProductImageDTO {
  const id = image._id.toString();
  return {
    id,
    // Served by the immutable image route (separate /api/images namespace —
    // see the note in that route file).
    url: `/api/images/${image.product.toString()}/${id}`,
    alt: image.alt,
    width: image.width,
    height: image.height,
  };
}

/**
 * Loads categories, brands and image metadata for a batch of products in
 * exactly three queries — never N+1, never the image Buffers.
 */
async function loadRelations(docs: ProductSchemaType[]): Promise<Relations> {
  const relations: Relations = {
    categories: new Map(),
    brands: new Map(),
    imagesByProduct: new Map(),
  };

  if (docs.length === 0) return relations;

  const categoryIds = [
    ...new Set(docs.map((doc) => doc.category?.toString()).filter(Boolean)),
  ] as string[];
  const brandIds = [
    ...new Set(docs.map((doc) => doc.brand?.toString()).filter(Boolean)),
  ] as string[];
  const productIds = docs.map((doc) => doc._id.toString());

  const [categories, brands, images] = await Promise.all([
    categoryIds.length
      ? Category.find({ _id: { $in: categoryIds } }).select("name slug").lean()
      : Promise.resolve([]),
    brandIds.length
      ? Brand.find({ _id: { $in: brandIds } }).select("name slug").lean()
      : Promise.resolve([]),
    // `data` is select:false, so only metadata comes back.
    ProductImage.find({ product: { $in: productIds } })
      .select("product alt sortOrder width height")
      .sort({ product: 1, sortOrder: 1 })
      .lean(),
  ]);

  for (const doc of categories) {
    relations.categories.set(doc._id.toString(), {
      id: doc._id.toString(),
      name: doc.name,
      slug: doc.slug,
    });
  }

  for (const doc of brands) {
    relations.brands.set(doc._id.toString(), {
      id: doc._id.toString(),
      name: doc.name,
      slug: doc.slug,
    });
  }

  for (const image of images) {
    const productId = image.product.toString();
    const list = relations.imagesByProduct.get(productId) ?? [];
    list.push(toImageDTO(image));
    relations.imagesByProduct.set(productId, list);
  }

  return relations;
}

function toSummary(doc: ProductSchemaType, relations: Relations): ProductSummary {
  const id = doc._id.toString();
  const images = relations.imagesByProduct.get(id) ?? [];

  return {
    id,
    name: doc.name,
    slug: doc.slug,
    price: doc.price,
    compareAtPrice: doc.compareAtPrice ?? undefined,
    stock: doc.stock,
    isFeatured: doc.isFeatured,
    rating: {
      average: doc.rating?.average ?? 0,
      count: doc.rating?.count ?? 0,
    },
    soldCount: doc.soldCount,
    category: doc.category
      ? relations.categories.get(doc.category.toString()) ?? null
      : null,
    brand: doc.brand ? relations.brands.get(doc.brand.toString()) ?? null : null,
    image: images[0] ?? null,
    createdAt: doc.createdAt,
  };
}

function toDetail(doc: ProductSchemaType, relations: Relations): ProductDetail {
  const summary = toSummary(doc, relations);
  const images = relations.imagesByProduct.get(summary.id) ?? [];

  return {
    ...summary,
    description: doc.description,
    tags: doc.tags ?? [],
    sku: doc.sku ?? undefined,
    images,
    variants: (doc.variants ?? [])
      .filter((variant) => variant.isActive)
      .map((variant) => ({
        id: variant._id.toString(),
        label: variant.label,
        price: variant.price,
        compareAtPrice: variant.compareAtPrice ?? undefined,
        stock: variant.stock,
        isActive: variant.isActive,
      })),
    seo: normalizeSeo(doc.seo),
    lowStockThreshold: doc.lowStockThreshold ?? 5,
  };
}

/**
 * Publishes every draft whose scheduled time has passed (Phase 9, S2).
 *
 * There is no cron: the storefront flips due products itself at the top
 * of each read, so "scheduled" honestly means "live by the next
 * storefront visit after the chosen instant". Each flip appends a
 * *system* version row (`changedBy: null`) so the automatic publish
 * shows up in the product's history, and a per-product guard in the
 * update filter makes concurrent reads flip a product at most once.
 * Failures are logged, never thrown — a broken flip must not take the
 * storefront down; the schedule simply fires on the next read.
 */
async function flipDuePublishes(): Promise<void> {
  try {
    await connectDB();

    const now = new Date();
    const due = await Product.find({ status: "draft", publishAt: { $lte: now } })
      .select({ _id: 1 })
      .lean();
    if (due.length === 0) return;

    for (const { _id } of due) {
      const flipped = await Product.findOneAndUpdate(
        { _id, status: "draft", publishAt: { $lte: now } },
        { $set: { status: "published", publishAt: null } },
        { returnDocument: "after" },
      );
      if (!flipped) continue; // a concurrent read published it first

      await recordProductVersion({
        productId: flipped._id.toString(),
        changeType: "status_changed",
        changedFields: ["status", "publishAt"],
        changedBy: null,
        note: "Scheduled publish",
        snapshot: snapshotOfProduct(flipped),
      });
    }
  } catch (error) {
    console.error(
      "[products] Failed to flip due publishes:",
      error instanceof Error ? error.message : error,
    );
  }
}

/**
 * Paged, filtered, sorted product search for the listing page and
 * `GET /api/products`.
 *
 * An unknown category/brand slug yields an empty page rather than an error —
 * the URL is still valid, it simply matches nothing.
 *
 * `options.categoryIds` overrides the slug lookup with an explicit id
 * list (Phase 13): a category page passes its whole subtree, so
 * "Electronics" also lists what lives under "Phones".
 */
export async function listProducts(
  query: ListProductsQuery,
  options: { categoryIds?: string[] } = {},
): Promise<{ items: ProductSummary[]; meta: PaginationMeta }> {
  await connectDB();
  await flipDuePublishes();

  const context: { categoryId?: string | string[]; brandId?: string } = {};

  if (options.categoryIds) {
    context.categoryId = options.categoryIds;
  } else if (query.category) {
    const category = await Category.findOne({ slug: query.category, isActive: true })
      .select("_id")
      .lean();
    if (!category) {
      return { items: [], meta: buildPaginationMeta(query.page, query.limit, 0) };
    }
    context.categoryId = category._id.toString();
  }

  if (query.brand) {
    const brand = await Brand.findOne({ slug: query.brand, isActive: true })
      .select("_id")
      .lean();
    if (!brand) {
      return { items: [], meta: buildPaginationMeta(query.page, query.limit, 0) };
    }
    context.brandId = brand._id.toString();
  }

  const filter = buildProductFilter(query, context);
  const sort = buildProductSort(query.sort);

  const [docs, total] = await Promise.all([
    Product.find(filter)
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Product.countDocuments(filter),
  ]);

  const items = await hydrate(docs);

  return { items, meta: buildPaginationMeta(query.page, query.limit, total) };
}

async function hydrate(docs: ProductSchemaType[]): Promise<ProductSummary[]> {
  const relations = await loadRelations(docs);
  return docs.map((doc) => toSummary(doc, relations));
}

/** Published product by slug, or `null` (drafts/archived are invisible). */
export async function getProductBySlug(slug: string): Promise<ProductDetail | null> {
  await connectDB();
  await flipDuePublishes();

  const doc = await Product.findOne({ slug, status: "published" }).lean();
  if (!doc) return null;

  const relations = await loadRelations([doc]);

  // Phase 13: the detail page shows the brand's logo. One metadata-only
  // query, only ever run for a single product — list pages never pay for it.
  if (doc.brand) {
    const brandId = doc.brand.toString();
    const logo = (await listTaxonomyImages("brand", [brandId])).get(brandId);
    const ref = relations.brands.get(brandId);
    if (logo && ref) ref.imageUrl = logo.url;
  }

  return toDetail(doc, relations);
}

/** Home page "Featured" rail. */
export async function getFeaturedProducts(limit = 8): Promise<ProductSummary[]> {
  await connectDB();
  await flipDuePublishes();

  const docs = await Product.find({ status: "published", isFeatured: true })
    .sort({ soldCount: -1, createdAt: -1 })
    .limit(limit)
    .lean();

  return hydrate(docs);
}

/** Home page "New arrivals" rail. */
export async function getNewArrivals(limit = 8): Promise<ProductSummary[]> {
  await connectDB();
  await flipDuePublishes();

  const docs = await Product.find({ status: "published" })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .lean();

  return hydrate(docs);
}

/**
 * Home page "Best sellers" rail (Phase 13).
 *
 * `soldCount` only ever moves when an order is placed, so the `$gt: 0`
 * guard keeps products nobody has bought out of the rail — without it
 * the section would just echo "New arrivals" with a different title.
 * Ties break on recency so the row is deterministic.
 */
export async function getBestSellers(limit = 8): Promise<ProductSummary[]> {
  await connectDB();
  await flipDuePublishes();

  const docs = await Product.find({ status: "published", soldCount: { $gt: 0 } })
    .sort({ soldCount: -1, createdAt: -1, _id: -1 })
    .limit(limit)
    .lean();

  return hydrate(docs);
}

/** Same-category alternatives shown on the product detail page. */
export async function getRelatedProducts(
  productId: string,
  categoryId: string,
  limit = 4,
): Promise<ProductSummary[]> {
  await connectDB();
  await flipDuePublishes();

  const docs = await Product.find({
    status: "published",
    category: categoryId,
    _id: { $ne: productId },
  })
    .sort({ soldCount: -1, createdAt: -1 })
    .limit(limit)
    .lean();

  return hydrate(docs);
}
