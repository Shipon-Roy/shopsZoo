import { Types, type QueryFilter } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { isDuplicateKeyError } from "@/lib/utils/mongo";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import { slugify } from "@/lib/utils/slug";
import { Category, type CategorySchemaType } from "@/models/Category";
import { Product } from "@/models/Product";
import type {
  CreateCategoryInput,
  ListTaxonomyQuery,
  UpdateCategoryInput,
} from "@/lib/validations/admin.schema";
import type { PaginationMeta } from "@/types/api";

import { recordActivity } from "./activity-log.service";
import { deleteTaxonomyImage, listTaxonomyImages } from "./taxonomy-images.service";

/**
 * Write-side service for categories (Phase 4 dashboard).
 *
 * The storefront read model stays in `catalog.service.ts` and keeps
 * returning only `isActive` rows; everything here is guarded by
 * `requirePermission("categories", …)` at the route layer.
 */

export interface AdminCategoryDTO {
  id: string;
  name: string;
  slug: string;
  description?: string;
  /** `null` = top-level category (Phase 13). */
  parent: string | null;
  isActive: boolean;
  sortOrder: number;
  /** Cover image URL when one has been uploaded (Phase 13). */
  imageUrl?: string;
  /** Products referencing this category, in any status. */
  productCount: number;
  /** Of those, how many are visible on the storefront. */
  publishedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function toAdminDTO(
  doc: CategorySchemaType,
  counts: { total: number; published: number },
  imageUrl?: string,
): AdminCategoryDTO {
  return {
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? undefined,
    parent: doc.parent ? doc.parent.toString() : null,
    isActive: doc.isActive,
    sortOrder: doc.sortOrder,
    ...(imageUrl ? { imageUrl } : {}),
    productCount: counts.total,
    publishedCount: counts.published,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Validates a `parent` reference and rejects cycles (Phase 13).
 *
 * Walks the existing ancestor chain from the proposed parent: reaching
 * `selfId` means the move would make the category its own ancestor.
 * Depth is unlimited by design, so the walk stops on a repeated id if a
 * legacy row ever corrupted the chain — the write still fails, it just
 * fails with the cycle message rather than looping forever.
 */
async function assertParentAllowed(parentId: string, selfId?: string): Promise<void> {
  if (selfId && parentId === selfId) {
    throw new BadRequestError("A category cannot be its own parent", [
      { path: "parent", message: "A category cannot be its own parent" },
    ]);
  }

  const seen = new Set<string>();
  let cursor: string | null = parentId;

  while (cursor) {
    if (cursor === selfId) {
      throw new BadRequestError("That move would make the category its own ancestor", [
        { path: "parent", message: "That move would make the category its own ancestor" },
      ]);
    }
    if (seen.has(cursor)) break;
    seen.add(cursor);

    const doc: { parent?: unknown } | null = await Category.findById(cursor)
      .select("parent")
      .lean();
    if (!doc) {
      throw new BadRequestError("Parent category not found", [
        { path: "parent", message: "Parent category not found" },
      ]);
    }
    cursor = doc.parent ? doc.parent.toString() : null;
  }
}

/** Total + published product counts per category id. */
async function countByCategory(): Promise<Map<string, { total: number; published: number }>> {
  const rows = await Product.aggregate<{ _id: unknown; total: number; published: number }>([
    {
      $group: {
        _id: "$category",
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

/** All categories (incl. inactive) for the dashboard table. */
export async function listCategoriesAdmin(
  query: ListTaxonomyQuery,
): Promise<{ items: AdminCategoryDTO[]; meta: PaginationMeta }> {
  await connectDB();

  const filter: QueryFilter<CategorySchemaType> = {};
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
    Category.find(filter)
      .sort({ sortOrder: 1, name: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Category.countDocuments(filter),
    countByCategory(),
  ]);

  const images = await listTaxonomyImages(
    "category",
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

/** Single category by id (any status), or `null`. */
export async function getCategoryAdmin(id: string): Promise<AdminCategoryDTO | null> {
  await connectDB();

  const doc = await Category.findById(id).lean();
  if (!doc) return null;

  const [counts, images] = await Promise.all([
    countByCategory(),
    listTaxonomyImages("category", [id]),
  ]);
  return toAdminDTO(
    doc,
    counts.get(doc._id.toString()) ?? { total: 0, published: 0 },
    images.get(id)?.url,
  );
}

/**
 * Every category (any status) as `{id, name, parent}` — the parent
 * select in the dashboard form (Phase 13).
 *
 * Inactive rows are included on purpose: a hierarchy must stay editable
 * even while a branch is hidden from the storefront, and the select is
 * what lets an operator move products' parentage without re-enabling it.
 */
export async function listCategoryOptions(): Promise<
  { id: string; name: string; parent: string | null }[]
> {
  await connectDB();

  const docs = await Category.find({})
    .select("name parent")
    .sort({ sortOrder: 1, name: 1 })
    .lean();

  return docs.map((doc) => ({
    id: doc._id.toString(),
    name: doc.name,
    parent: doc.parent ? doc.parent.toString() : null,
  }));
}

async function ensureSlugAvailable(slug: string): Promise<void> {
  const existing = await Category.findOne({ slug }).select("_id").lean();
  if (existing) {
    throw new ConflictError(`A category with the slug "${slug}" already exists`);
  }
}

export async function createCategory(
  input: CreateCategoryInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<AdminCategoryDTO> {
  await connectDB();

  const slug = input.slug ?? slugify(input.name);
  await ensureSlugAvailable(slug);
  // Phase 13: a brand-new row cannot be part of a cycle yet, but the
  // parent must exist — a dangling id would silently vanish from nav.
  if (input.parent) await assertParentAllowed(input.parent);

  try {
    const doc = await Category.create({
      name: input.name,
      slug,
      description: input.description || undefined,
      parent: input.parent ?? null,
      isActive: input.isActive,
      sortOrder: input.sortOrder,
    });

    const summary = toAdminDTO(doc, { total: 0, published: 0 });

    await recordActivity({
      actor: actor.id,
      actorRole: actor.role,
      action: "created",
      module: "categories",
      targetId: summary.id,
      targetModel: "Category",
      description: `Created category ${summary.name}`,
      metadata: { slug: summary.slug },
      ...requestMeta,
    });

    return summary;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ConflictError(`A category with the slug "${slug}" already exists`);
    }
    throw error;
  }
}

export async function updateCategory(
  id: string,
  input: UpdateCategoryInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<AdminCategoryDTO> {
  await connectDB();

  const doc = await Category.findById(id);
  if (!doc) throw new NotFoundError("Category");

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
  // Phase 13: absent keeps the parent, `null` promotes to top level.
  if (input.parent !== undefined) {
    const nextParent = input.parent;
    const currentParent = doc.parent ? doc.parent.toString() : null;
    if (nextParent !== currentParent) {
      if (nextParent) await assertParentAllowed(nextParent, id);
      doc.parent = nextParent ? new Types.ObjectId(nextParent) : null;
      changedFields.push("parent");
    }
  }
  if (input.isActive !== undefined && input.isActive !== doc.isActive) {
    doc.isActive = input.isActive;
    changedFields.push("isActive");
  }
  if (input.sortOrder !== undefined && input.sortOrder !== doc.sortOrder) {
    doc.sortOrder = input.sortOrder;
    changedFields.push("sortOrder");
  }

  if (changedFields.length === 0) {
    const [counts, images] = await Promise.all([
      countByCategory(),
      listTaxonomyImages("category", [id]),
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
      throw new ConflictError(`A category with the slug "${doc.slug}" already exists`);
    }
    throw error;
  }

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "updated",
    module: "categories",
    targetId: id,
    targetModel: "Category",
    description: `Updated category ${doc.name}`,
    metadata: { fields: changedFields },
    ...requestMeta,
  });

  const [counts, images] = await Promise.all([
    countByCategory(),
    listTaxonomyImages("category", [id]),
  ]);
  return toAdminDTO(doc, counts.get(id) ?? { total: 0, published: 0 }, images.get(id)?.url);
}

/**
 * Hard-deletes a category. Blocked while any product still references it
 * or while it still has sub-categories — deactivating (`isActive: false`)
 * is the safe way to hide a category.
 */
export async function deleteCategory(
  id: string,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<{ deleted: true }> {
  await connectDB();

  const doc = await Category.findById(id).lean();
  if (!doc) throw new NotFoundError("Category");

  const productCount = await Product.countDocuments({ category: id });
  if (productCount > 0) {
    throw new ConflictError(
      `${productCount} product${productCount === 1 ? "" : "s"} still use this category — ` +
        "reassign or remove them first, or deactivate the category instead",
    );
  }

  // Phase 13: a parent with children would leave them pointing at a row
  // that no longer exists, silently dropping a whole subtree from nav.
  const childCount = await Category.countDocuments({ parent: id });
  if (childCount > 0) {
    throw new ConflictError(
      `${childCount} subcategor${childCount === 1 ? "y" : "ies"} still live under this category — ` +
        "move or delete them first, or deactivate the category instead",
    );
  }

  await Category.deleteOne({ _id: id });

  // Best-effort: an orphaned image row would keep serving bytes forever.
  await deleteTaxonomyImage("category", id, doc.name, actor, requestMeta).catch(
    () => undefined,
  );

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "deleted",
    module: "categories",
    targetId: id,
    targetModel: "Category",
    description: `Deleted category ${doc.name}`,
    metadata: { slug: doc.slug },
    ...requestMeta,
  });

  return { deleted: true };
}
