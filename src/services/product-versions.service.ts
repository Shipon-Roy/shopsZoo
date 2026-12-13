import { Types } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { normalizeSeo } from "@/lib/catalog/seo";
import { connectDB } from "@/lib/db";
import { ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { isDuplicateKeyError } from "@/lib/utils/mongo";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Product, type ProductSchemaType } from "@/models/Product";
import {
  ProductVersion,
  type ProductVersionSchemaType,
  type ProductVersionSnapshot,
} from "@/models/ProductVersion";
import { User } from "@/models/User";
import type { PaginationMeta } from "@/types/api";

import { recordActivity } from "./activity-log.service";

/**
 * Version history for products (Phase 9, S1).
 *
 * Writers live in `product-admin.service.ts`: it calls
 * `recordProductVersion()` after every create / edit / status change so
 * the history hooks sit next to the mutations they mirror. This module
 * owns the rows themselves: recording (fire-and-forget), reading the
 * append-only list, and restoring an old snapshot as a *new* version.
 *
 * Recording never throws — a failed version row must not break the
 * business operation that triggered it (same contract as
 * `recordActivity`).
 */

export type VersionChangeType = "created" | "updated" | "status_changed" | "restored";

/** Every field captured in a snapshot, in restore order. */
export const SNAPSHOT_FIELDS = [
  "name",
  "slug",
  "description",
  "category",
  "brand",
  "sku",
  "price",
  "compareAtPrice",
  "stock",
  "tags",
  "isFeatured",
  "status",
  // Phase 13: SEO + the per-product low-stock trigger. Variant rows are
  // deliberately *not* snapshotted — they are an array of sub-documents
  // with their own live stock, so restoring one would silently rewrite
  // inventory that has already moved. Restoring re-applies everything
  // except `variants` (documented limitation).
  "seo",
  "lowStockThreshold",
] as const;

/** A version row as the dashboard renders it (labels hydrated). */
export interface ProductVersionRow {
  id: string;
  version: number;
  changeType: VersionChangeType;
  changedFields: string[];
  note?: string;
  changedBy: { id: string; name: string } | null;
  createdAt: string;
  snapshot: ProductVersionSnapshot & { categoryName?: string; brandName?: string };
}

type LeanVersion = ProductVersionSchemaType & { _id: Types.ObjectId };

/* ------------------------------------------------------------------ */
/* Snapshot helpers                                                    */
/* ------------------------------------------------------------------ */

/** Full point-in-time snapshot of a product document. */
export function snapshotOfProduct(doc: ProductSchemaType): ProductVersionSnapshot {
  return {
    name: doc.name,
    slug: doc.slug,
    description: doc.description,
    category: doc.category,
    brand: doc.brand,
    sku: doc.sku,
    price: doc.price,
    compareAtPrice: doc.compareAtPrice,
    stock: doc.stock,
    tags: [...(doc.tags ?? [])],
    isFeatured: doc.isFeatured,
    status: doc.status,
    seo: normalizeSeo(doc.seo),
    // Coalesced so a row written before Phase 13 (or a doc hydrated
    // without the path) still yields a usable, restorable number.
    lowStockThreshold: doc.lowStockThreshold ?? 5,
  };
}

/**
 * Normalised equality for snapshot fields: ObjectIds compare by string,
 * `undefined` and `null` both mean "absent", arrays compare element-wise
 * and plain objects (the SEO block) compare by content.
 */
function sameValue(a: unknown, b: unknown): boolean {
  const norm = (value: unknown): unknown => {
    if (value === undefined || value === null) return null;
    if (value instanceof Types.ObjectId) return value.toString();
    return value;
  };
  const left = norm(a);
  const right = norm(b);
  if (Array.isArray(left) || Array.isArray(right)) {
    return JSON.stringify(left ?? []) === JSON.stringify(right ?? []);
  }
  if (
    left !== null &&
    right !== null &&
    typeof left === "object" &&
    typeof right === "object"
  ) {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  return left === right;
}

/* ------------------------------------------------------------------ */
/* Recording (fire-and-forget)                                         */
/* ------------------------------------------------------------------ */

export interface RecordProductVersionInput {
  productId: string;
  changeType: VersionChangeType;
  changedFields: string[];
  /** null / omitted → system row (scheduled publishing, S2). */
  changedBy?: string | null;
  note?: string;
  snapshot: ProductVersionSnapshot;
}

/**
 * Appends one version row. Never throws: returns the assigned version
 * number, or null when the row could not be written (logged). A unique
 * index race on `{product, version}` is retried once with a fresh
 * max + 1.
 */
export async function recordProductVersion(
  input: RecordProductVersionInput,
): Promise<number | null> {
  try {
    await connectDB();

    const product = new Types.ObjectId(input.productId);

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const latest = await ProductVersion.findOne({ product })
          .sort({ version: -1 })
          .select({ version: 1 })
          .lean();
        const version = (latest?.version ?? 0) + 1;

        await ProductVersion.create({
          product,
          version,
          changeType: input.changeType,
          changedFields: input.changedFields,
          snapshot: input.snapshot,
          changedBy: input.changedBy ? new Types.ObjectId(input.changedBy) : null,
          note: input.note,
        });

        return version;
      } catch (error) {
        if (isDuplicateKeyError(error) && attempt === 0) continue;
        throw error;
      }
    }

    return null;
  } catch (error) {
    console.error(
      "[product-versions] Failed to record version:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/** Attaches category/brand display names with exactly two queries. */
async function hydrateVersions(docs: LeanVersion[]): Promise<ProductVersionRow[]> {
  const categoryIds = [
    ...new Set(docs.map((doc) => String(doc.snapshot.category)).filter(Boolean)),
  ];
  const brandIds = [
    ...new Set(
      docs.map((doc) => (doc.snapshot.brand ? String(doc.snapshot.brand) : "")).filter(Boolean),
    ),
  ];

  const [categories, brands] = await Promise.all([
    categoryIds.length
      ? Category.find({ _id: { $in: categoryIds } })
          .select({ name: 1 })
          .lean()
      : Promise.resolve([]),
    brandIds.length
      ? Brand.find({ _id: { $in: brandIds } })
          .select({ name: 1 })
          .lean()
      : Promise.resolve([]),
  ]);

  const categoryName = new Map(categories.map((row) => [String(row._id), row.name]));
  const brandName = new Map(brands.map((row) => [String(row._id), row.name]));

  return docs.map((doc) => {
    const snapshot = { ...doc.snapshot } as ProductVersionSnapshot & {
      categoryName?: string;
      brandName?: string;
    };
    if (doc.snapshot.category) {
      snapshot.categoryName = categoryName.get(String(doc.snapshot.category));
    }
    if (doc.snapshot.brand) {
      snapshot.brandName = brandName.get(String(doc.snapshot.brand));
    }

    return {
      id: doc._id.toString(),
      version: doc.version,
      changeType: doc.changeType as VersionChangeType,
      changedFields: doc.changedFields ?? [],
      note: doc.note ?? undefined,
      changedBy: doc.changedBy
        ? {
            id: String(doc.changedBy),
            // The name is filled in by hydrateActors; a missing user
            // (deleted account) degrades to a readable label there.
            name: "",
          }
        : null,
      createdAt: doc.createdAt.toISOString(),
      snapshot,
    };
  });
}

/**
 * Fills actor names for rows that have one. Kept separate so the two
 * label queries above stay the only taxonomy lookups.
 */
async function hydrateActors(rows: ProductVersionRow[]): Promise<ProductVersionRow[]> {
  const ids = [
    ...new Set(rows.map((row) => (row.changedBy ? row.changedBy.id : "")).filter(Boolean)),
  ];
  if (ids.length === 0) return rows;

  const users = await User.find({ _id: { $in: ids } })
    .select({ name: 1, role: 1 })
    .lean();
  const byId = new Map(users.map((row) => [String(row._id), row]));

  return rows.map((row) => {
    if (!row.changedBy) return row;
    const actor = byId.get(row.changedBy.id);
    return {
      ...row,
      changedBy: {
        id: row.changedBy.id,
        name: actor?.name ?? "Deleted account",
      },
    };
  });
}

/**
 * Newest-first page of a product's version history.
 * 404s for a product that does not exist (the route already validated
 * the id format).
 */
export async function listProductVersions(
  productId: string,
  query: { page: number; limit: number },
): Promise<{ items: ProductVersionRow[]; meta: PaginationMeta }> {
  await connectDB();

  const exists = await Product.exists({ _id: productId });
  if (!exists) throw new NotFoundError("Product");

  const filter = { product: productId };
  const [total, docs] = await Promise.all([
    ProductVersion.countDocuments(filter),
    ProductVersion.find(filter)
      .sort({ version: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
  ]);

  const rows = await hydrateVersions(docs as LeanVersion[]);
  return { items: await hydrateActors(rows), meta: buildPaginationMeta(query.page, query.limit, total) };
}

/** One version row. 404 when unknown — or when it belongs to another product. */
export async function getProductVersion(
  productId: string,
  versionId: string,
): Promise<ProductVersionRow> {
  await connectDB();

  const doc = await ProductVersion.findOne({ _id: versionId, product: productId }).lean();
  if (!doc) throw new NotFoundError("Product version");

  const rows = await hydrateVersions([doc as LeanVersion]);
  return (await hydrateActors(rows))[0];
}

/* ------------------------------------------------------------------ */
/* Restore                                                             */
/* ------------------------------------------------------------------ */

/**
 * Re-applies an old snapshot to the live product.
 *
 * History is never rewritten: the restore itself appends a new
 * `restored` version row (so the "before" state stays recoverable), then
 * writes an activity-log entry. A slug that another product has taken
 * since answers 409 instead of silently renaming the other product.
 * Requires `products:update` at the route layer.
 */
export async function restoreProductVersion(
  productId: string,
  versionId: string,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<{ version: number | null; changedFields: string[] }> {
  await connectDB();

  const version = await ProductVersion.findOne({ _id: versionId, product: productId }).lean();
  if (!version) throw new NotFoundError("Product version");

  const doc = await Product.findById(productId);
  if (!doc) throw new NotFoundError("Product");

  const snap = version.snapshot;

  if (snap.slug !== doc.slug) {
    const taken = await Product.exists({ slug: snap.slug, _id: { $ne: doc._id } });
    if (taken) {
      throw new ConflictError(`A product with the slug "${snap.slug}" already exists`);
    }
  }

  const changedFields = SNAPSHOT_FIELDS.filter(
    (field) =>
      !sameValue(
        (doc as unknown as Record<string, unknown>)[field],
        (snap as unknown as Record<string, unknown>)[field],
      ),
  );

  // Apply every snapshot field — a restore brings back the whole state,
  // not only the fields that happen to differ (nullables → undefined so
  // Mongoose unsets them).
  doc.name = snap.name;
  doc.slug = snap.slug;
  doc.description = snap.description;
  doc.category = snap.category;
  doc.brand = snap.brand ?? undefined;
  doc.sku = snap.sku ?? undefined;
  doc.price = snap.price;
  doc.compareAtPrice = snap.compareAtPrice ?? undefined;
  doc.stock = snap.stock;
  doc.tags = [...snap.tags];
  doc.isFeatured = snap.isFeatured;
  doc.status = snap.status;
  // Phase 13: `undefined` unsets the block, so restoring a pre-Phase-13
  // version cleanly removes the SEO overrides instead of leaving stale
  // meta text behind. `variants` is intentionally left alone (see
  // SNAPSHOT_FIELDS).
  doc.seo = normalizeSeo(snap.seo);
  doc.lowStockThreshold = snap.lowStockThreshold ?? 5;

  try {
    await doc.save();
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ConflictError(
        doc.sku
          ? `A product with the SKU "${doc.sku}" already exists`
          : `A product with the slug "${doc.slug}" already exists`,
      );
    }
    throw error;
  }

  const restoredVersion = await recordProductVersion({
    productId,
    changeType: "restored",
    changedFields,
    changedBy: actor.id,
    note: `Restored from version ${version.version}`,
    snapshot: snapshotOfProduct(doc),
  });

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "restored",
    module: "products",
    targetId: productId,
    targetModel: "Product",
    description: `Restored product ${doc.name} to version ${version.version}`,
    metadata: { fromVersion: version.version, changedFields },
    ...requestMeta,
  });

  return { version: restoredVersion, changedFields };
}
