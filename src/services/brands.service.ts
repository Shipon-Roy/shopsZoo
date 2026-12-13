import type { QueryFilter } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { isDuplicateKeyError } from "@/lib/utils/mongo";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import { slugify } from "@/lib/utils/slug";
import { Brand, type BrandSchemaType } from "@/models/Brand";
import { Product } from "@/models/Product";
import type {
  CreateBrandInput,
  ListTaxonomyQuery,
  UpdateBrandInput,
} from "@/lib/validations/admin.schema";
import type { PaginationMeta } from "@/types/api";

import { recordActivity } from "./activity-log.service";
import { deleteTaxonomyImage, listTaxonomyImages } from "./taxonomy-images.service";

/**
 * Write-side service for brands (Phase 4 dashboard).
 *
 * Mirrors `categories.service.ts`; the storefront read model stays in
 * `catalog.service.ts` and keeps returning only `isActive` rows.
 */

export interface AdminBrandDTO {
  id: string;
  name: string;
  slug: string;
  description?: string;
  isActive: boolean;
  /** Logo URL when one has been uploaded (Phase 13). */
  imageUrl?: string;
  /** Products referencing this brand, in any status. */
  productCount: number;
  /** Of those, how many are visible on the storefront. */
  publishedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function toAdminDTO(
  doc: BrandSchemaType,
  counts: { total: number; published: number },
  imageUrl?: string,
): AdminBrandDTO {
  return {
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? undefined,
    isActive: doc.isActive,
    ...(imageUrl ? { imageUrl } : {}),
    productCount: counts.total,
    publishedCount: counts.published,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/** Total + published product counts per brand id. */
async function countByBrand(): Promise<Map<string, { total: number; published: number }>> {
  const rows = await Product.aggregate<{ _id: unknown; total: number; published: number }>([
    {
      $group: {
        _id: "$brand",
        total: { $sum: 1 },
        published: {
          $sum: { $cond: [{ $eq: ["$status", "published"] }, 1, 0] },
        },
      },
    },
  ]);

  const counts = new Map<string, { total: number; published: number }>();
  for (const row of rows) {
    if (row._id == null) continue;
    counts.set(row._id.toString(), { total: row.total, published: row.published });
  }
  return counts;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** All brands (incl. inactive) for the dashboard table. */
export async function listBrandsAdmin(
  query: ListTaxonomyQuery,
): Promise<{ items: AdminBrandDTO[]; meta: PaginationMeta }> {
  await connectDB();

  const filter: QueryFilter<BrandSchemaType> = {};
  if (query.q) {
    const pattern = escapeRegex(query.q);
    filter.$or = [
      { name: { $regex: pattern, $options: "i" } },
      { slug: { $regex: pattern, $options: "i" } },
    ];
  }
  if (query.status === "active") filter.isActive = true;
  if (query.status === "inactive") filter.isActive = false;

  const [docs, total, counts] = await Promise.all([
    Brand.find(filter)
      .sort({ name: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Brand.countDocuments(filter),
    countByBrand(),
  ]);

  const images = await listTaxonomyImages(
    "brand",
    docs.map((doc) => doc._id.toString()),
  );

  return {
    items: docs.map((doc) =>
      toAdminDTO(
        doc,
        counts.get(doc._id.toString()) ?? { total: 0, published: 0 },
        images.get(doc._id.toString())?.url,
      ),
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/** Single brand by id (any status), or `null`. */
export async function getBrandAdmin(id: string): Promise<AdminBrandDTO | null> {
  await connectDB();

  const doc = await Brand.findById(id).lean();
  if (!doc) return null;

  const [counts, images] = await Promise.all([
    countByBrand(),
    listTaxonomyImages("brand", [id]),
  ]);
  return toAdminDTO(
    doc,
    counts.get(doc._id.toString()) ?? { total: 0, published: 0 },
    images.get(id)?.url,
  );
}

async function ensureSlugAvailable(slug: string): Promise<void> {
  const existing = await Brand.findOne({ slug }).select("_id").lean();
  if (existing) {
    throw new ConflictError(`A brand with the slug "${slug}" already exists`);
  }
}

export async function createBrand(
  input: CreateBrandInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<AdminBrandDTO> {
  await connectDB();

  const slug = input.slug ?? slugify(input.name);
  await ensureSlugAvailable(slug);

  try {
    const doc = await Brand.create({
      name: input.name,
      slug,
      description: input.description || undefined,
      isActive: input.isActive,
    });

    const summary = toAdminDTO(doc, { total: 0, published: 0 });

    await recordActivity({
      actor: actor.id,
      actorRole: actor.role,
      action: "created",
      module: "brands",
      targetId: summary.id,
      targetModel: "Brand",
      description: `Created brand ${summary.name}`,
      metadata: { slug: summary.slug },
      ...requestMeta,
    });

    return summary;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ConflictError(`A brand with the slug "${slug}" already exists`);
    }
    throw error;
  }
}

export async function updateBrand(
  id: string,
  input: UpdateBrandInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<AdminBrandDTO> {
  await connectDB();

  const doc = await Brand.findById(id);
  if (!doc) throw new NotFoundError("Brand");

  if (input.slug !== undefined && input.slug !== doc.slug) {
    await ensureSlugAvailable(input.slug);
  }

  const changedFields: string[] = [];

  if (input.name !== undefined && input.name !== doc.name) {
    doc.name = input.name;
    changedFields.push("name");
  }
  if (input.slug !== undefined && input.slug !== doc.slug) {
    doc.slug = input.slug;
    changedFields.push("slug");
  }
  if (input.description !== undefined && (input.description || undefined) !== doc.description) {
    doc.description = input.description || undefined;
    changedFields.push("description");
  }
  if (input.isActive !== undefined && input.isActive !== doc.isActive) {
    doc.isActive = input.isActive;
    changedFields.push("isActive");
  }

  if (changedFields.length === 0) {
    const [counts, images] = await Promise.all([
      countByBrand(),
      listTaxonomyImages("brand", [id]),
    ]);
    return toAdminDTO(
      doc,
      counts.get(id) ?? { total: 0, published: 0 },
      images.get(id)?.url,
    );
  }

  try {
    await doc.save();
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ConflictError(`A brand with the slug "${doc.slug}" already exists`);
    }
    throw error;
  }

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "updated",
    module: "brands",
    targetId: id,
    targetModel: "Brand",
    description: `Updated brand ${doc.name}`,
    metadata: { fields: changedFields },
    ...requestMeta,
  });

  const [counts, images] = await Promise.all([
    countByBrand(),
    listTaxonomyImages("brand", [id]),
  ]);
  return toAdminDTO(doc, counts.get(id) ?? { total: 0, published: 0 }, images.get(id)?.url);
}

/**
 * Hard-deletes a brand. Blocked while any product still references it —
 * deactivating (`isActive: false`) is the safe way to hide a brand.
 */
export async function deleteBrand(
  id: string,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<{ deleted: true }> {
  await connectDB();

  const doc = await Brand.findById(id).lean();
  if (!doc) throw new NotFoundError("Brand");

  const productCount = await Product.countDocuments({ brand: id });
  if (productCount > 0) {
    throw new ConflictError(
      `${productCount} product${productCount === 1 ? "" : "s"} still use this brand — ` +
        "reassign or remove them first, or deactivate the brand instead",
    );
  }

  await Brand.deleteOne({ _id: id });

  // Best-effort: an orphaned logo row would keep serving bytes forever.
  await deleteTaxonomyImage("brand", id, doc.name, actor, requestMeta).catch(
    () => undefined,
  );

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "deleted",
    module: "brands",
    targetId: id,
    targetModel: "Brand",
    description: `Deleted brand ${doc.name}`,
    metadata: { slug: doc.slug },
    ...requestMeta,
  });

  return { deleted: true };
}
