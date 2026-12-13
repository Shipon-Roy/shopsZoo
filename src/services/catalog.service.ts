import { connectDB } from "@/lib/db";
import { Brand, type BrandSchemaType } from "@/models/Brand";
import { Category, type CategorySchemaType } from "@/models/Category";
import { Product } from "@/models/Product";
import { listTaxonomyImages, type TaxonomyImageDTO } from "./taxonomy-images.service";

/**
 * Read-side service for the catalogue taxonomy (categories & brands).
 *
 * Only `isActive` rows are ever returned to the storefront; the dashboard's
 * write paths arrive in Phase 4 and will manage the flag.
 *
 * Phase 13 added the category hierarchy: navigation and the homepage
 * tiles only ever render *top-level* categories, while a category page
 * shows its direct children plus every product in the subtree.
 */

export interface CategoryDTO {
  id: string;
  name: string;
  slug: string;
  description?: string;
  /** `null` on a top-level category; absent on rows loaded without it. */
  parent?: string | null;
  /** Published products in the category — only present when requested. */
  productCount?: number;
  /** Cover image URL — only present when requested and one exists. */
  imageUrl?: string;
}

export interface BrandDTO {
  id: string;
  name: string;
  slug: string;
  description?: string;
  productCount?: number;
  /** Logo URL — only present when requested and one exists. */
  imageUrl?: string;
}

function toCategoryDTO(
  doc: CategorySchemaType,
  extras: { productCount?: number; image?: TaxonomyImageDTO } = {},
): CategoryDTO {
  return {
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? undefined,
    parent: doc.parent ? doc.parent.toString() : null,
    ...(extras.productCount === undefined ? {} : { productCount: extras.productCount }),
    ...(extras.image ? { imageUrl: extras.image.url } : {}),
  };
}

function toBrandDTO(
  doc: BrandSchemaType,
  extras: { productCount?: number; image?: TaxonomyImageDTO } = {},
): BrandDTO {
  return {
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? undefined,
    ...(extras.productCount === undefined ? {} : { productCount: extras.productCount }),
    ...(extras.image ? { imageUrl: extras.image.url } : {}),
  };
}

/** Published-product counts keyed by category/brand id. */
async function countPublishedBy(field: "category" | "brand"): Promise<Map<string, number>> {
  const rows = await Product.aggregate<{ _id: unknown; count: number }>([
    { $match: { status: "published" } },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ]);

  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row._id == null) continue;
    counts.set(row._id.toString(), row.count);
  }
  return counts;
}

export interface ListCatalogTaxonomyOptions {
  withCounts?: boolean;
  /** Top-level rows only — what the nav and the homepage tiles render. */
  rootOnly?: boolean;
  /** Attach `imageUrl` when the row has an image. */
  withImage?: boolean;
}

/** Active categories in display order. */
export async function listCategories(
  options: ListCatalogTaxonomyOptions = {},
): Promise<CategoryDTO[]> {
  await connectDB();

  const categories = await Category.find({
    isActive: true,
    ...(options.rootOnly ? { parent: null } : {}),
  })
    .sort({ sortOrder: 1, name: 1 })
    .lean();

  const [counts, images] = await Promise.all([
    options.withCounts ? countPublishedBy("category") : null,
    options.withImage
      ? listTaxonomyImages("category", categories.map((doc) => doc._id.toString()))
      : null,
  ]);

  return categories.map((doc) =>
    toCategoryDTO(doc, {
      ...(counts ? { productCount: counts.get(doc._id.toString()) ?? 0 } : {}),
      ...(images ? { image: images.get(doc._id.toString()) } : {}),
    }),
  );
}

export interface CategoryPageResult {
  category: CategoryDTO;
  /** Direct children, in display order — the sub-category chips. */
  children: CategoryDTO[];
}

/** Single active category by slug with its children, or `null`. */
export async function getCategoryBySlug(slug: string): Promise<CategoryDTO | null> {
  const found = await getCategoryPage(slug);
  return found?.category ?? null;
}

/** Single active category by slug plus its direct children. */
export async function getCategoryPage(slug: string): Promise<CategoryPageResult | null> {
  await connectDB();

  const category = await Category.findOne({ slug, isActive: true }).lean();
  if (!category) return null;

  const [counts, images, children] = await Promise.all([
    countPublishedBy("category"),
    listTaxonomyImages("category", [category._id.toString()]),
    Category.find({ parent: category._id, isActive: true })
      .sort({ sortOrder: 1, name: 1 })
      .lean(),
  ]);

  const childIds = children.map((doc) => doc._id.toString());
  const childImages = await listTaxonomyImages("category", childIds);

  return {
    category: toCategoryDTO(category, {
      productCount: counts.get(category._id.toString()) ?? 0,
      image: images.get(category._id.toString()),
    }),
    children: children.map((doc) =>
      toCategoryDTO(doc, {
        productCount: counts.get(doc._id.toString()) ?? 0,
        image: childImages.get(doc._id.toString()),
      }),
    ),
  };
}

/**
 * `categoryId` plus every active category beneath it, for listing a
 * category page's whole subtree.
 *
 * Breadth-first over `parent` links with a visited set: depth is
 * unlimited by design (the write side only rejects cycles), so a plain
 * recursive query could spin on a corrupted row.
 */
export async function getCategorySubtreeIds(categoryId: string): Promise<string[]> {
  await connectDB();

  const all = await Category.find({ isActive: true }).select("parent").lean();
  const childrenOf = new Map<string, string[]>();
  for (const doc of all) {
    const parent = doc.parent?.toString();
    if (!parent) continue;
    const bucket = childrenOf.get(parent);
    if (bucket) bucket.push(doc._id.toString());
    else childrenOf.set(parent, [doc._id.toString()]);
  }

  const result: string[] = [];
  const seen = new Set<string>([categoryId]);
  const queue = [categoryId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    result.push(current);
    for (const child of childrenOf.get(current) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      queue.push(child);
    }
  }
  return result;
}

/** Active brands in alphabetical order (optionally with product counts). */
export async function listBrands(
  options: ListCatalogTaxonomyOptions = {},
): Promise<BrandDTO[]> {
  await connectDB();

  const brands = await Brand.find({ isActive: true })
    .sort({ name: 1 })
    .lean();

  const [counts, images] = await Promise.all([
    options.withCounts ? countPublishedBy("brand") : null,
    options.withImage
      ? listTaxonomyImages("brand", brands.map((doc) => doc._id.toString()))
      : null,
  ]);

  return brands.map((doc) =>
    toBrandDTO(doc, {
      ...(counts ? { productCount: counts.get(doc._id.toString()) ?? 0 } : {}),
      ...(images ? { image: images.get(doc._id.toString()) } : {}),
    }),
  );
}

/** Single active brand by slug, or `null`. */
export async function getBrandBySlug(slug: string): Promise<BrandDTO | null> {
  await connectDB();

  const brand = await Brand.findOne({ slug, isActive: true }).lean();
  if (!brand) return null;

  const [counts, images] = await Promise.all([
    countPublishedBy("brand"),
    listTaxonomyImages("brand", [brand._id.toString()]),
  ]);

  return toBrandDTO(brand, {
    productCount: counts.get(brand._id.toString()) ?? 0,
    image: images.get(brand._id.toString()),
  });
}
