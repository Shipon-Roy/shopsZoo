import { connectDB } from "@/lib/db";
import { Brand, type BrandSchemaType } from "@/models/Brand";
import { Category, type CategorySchemaType } from "@/models/Category";
import { Product } from "@/models/Product";

/**
 * Read-side service for the catalogue taxonomy (categories & brands).
 *
 * Only `isActive` rows are ever returned to the storefront; the dashboard's
 * write paths arrive in Phase 4 and will manage the flag.
 */

export interface CategoryDTO {
  id: string;
  name: string;
  slug: string;
  description?: string;
  /** Published products in the category — only present when requested. */
  productCount?: number;
}

export interface BrandDTO {
  id: string;
  name: string;
  slug: string;
  description?: string;
  productCount?: number;
}

function toCategoryDTO(doc: CategorySchemaType, productCount?: number): CategoryDTO {
  return {
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? undefined,
    ...(productCount === undefined ? {} : { productCount }),
  };
}

function toBrandDTO(doc: BrandSchemaType, productCount?: number): BrandDTO {
  return {
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? undefined,
    ...(productCount === undefined ? {} : { productCount }),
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

/** Active categories in display order (optionally with product counts). */
export async function listCategories(options: { withCounts?: boolean } = {}): Promise<CategoryDTO[]> {
  await connectDB();

  const categories = await Category.find({ isActive: true })
    .sort({ sortOrder: 1, name: 1 })
    .lean();

  const counts = options.withCounts ? await countPublishedBy("category") : null;

  return categories.map((doc) =>
    toCategoryDTO(doc, counts ? (counts.get(doc._id.toString()) ?? 0) : undefined),
  );
}

/** Single active category by slug, or `null`. */
export async function getCategoryBySlug(slug: string): Promise<CategoryDTO | null> {
  await connectDB();

  const category = await Category.findOne({ slug, isActive: true }).lean();
  if (!category) return null;

  const counts = await countPublishedBy("category");
  return toCategoryDTO(category, counts.get(category._id.toString()) ?? 0);
}

/** Active brands in alphabetical order (optionally with product counts). */
export async function listBrands(options: { withCounts?: boolean } = {}): Promise<BrandDTO[]> {
  await connectDB();

  const brands = await Brand.find({ isActive: true })
    .sort({ name: 1 })
    .lean();

  const counts = options.withCounts ? await countPublishedBy("brand") : null;

  return brands.map((doc) =>
    toBrandDTO(doc, counts ? (counts.get(doc._id.toString()) ?? 0) : undefined),
  );
}

/** Single active brand by slug, or `null`. */
export async function getBrandBySlug(slug: string): Promise<BrandDTO | null> {
  await connectDB();

  const brand = await Brand.findOne({ slug, isActive: true }).lean();
  if (!brand) return null;

  const counts = await countPublishedBy("brand");
  return toBrandDTO(brand, counts.get(brand._id.toString()) ?? 0);
}
