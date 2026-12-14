import { Types, type QueryFilter } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors/api-error";
import { isDuplicateKeyError } from "@/lib/utils/mongo";
import { hasPermission } from "@/lib/permissions";
import { validateImageBuffer } from "@/lib/utils/image";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import { slugify } from "@/lib/utils/slug";
import { deriveFromVariants } from "@/lib/catalog/variants";
import { normalizeSeo } from "@/lib/catalog/seo";
import { IMAGE_UPLOAD, type ProductStatus } from "@/config/constants";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import {
  Product,
  type ProductApprovalStatus,
  type ProductSchemaType,
  type ProductVariant,
} from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import type {
  ApprovalActionInput,
  CreateProductInput,
  ListAdminProductsQuery,
  ProductVariantInput,
  UpdateImageInput,
  UpdateProductInput,
} from "@/lib/validations/admin.schema";
import type { PaginationMeta } from "@/types/api";

import { recordActivity } from "./activity-log.service";
import { purgeProductFromCarts } from "./cart.service";
import { recordMovementSafe } from "./inventory.service";
import { recordProductVersion, snapshotOfProduct } from "./product-versions.service";
import {
  toImageDTO,
  type ProductImageDTO,
  type RelationRef,
} from "./products.service";

/**
 * Write-side service for products and their images (Phase 4 dashboard).
 *
 * The storefront read model stays in `products.service.ts` and only ever
 * returns `published` products; every function here can see and touch all
 * statuses and is guarded by `requirePermission("products", …)` at the
 * route layer (`status` changes require the separate `products:publish`).
 */

export interface AdminProductListItem {
  id: string;
  name: string;
  slug: string;
  status: ProductStatus;
  /** Scheduled publish time (S2); null = not scheduled. */
  publishAt: Date | null;
  /** Content approval state (S3). */
  approval: { status: ProductApprovalStatus; note?: string; at?: Date | null };
  price: number;
  compareAtPrice?: number;
  stock: number;
  isFeatured: boolean;
  sku?: string;
  soldCount: number;
  category: RelationRef | null;
  brand: RelationRef | null;
  image: ProductImageDTO | null;
  imageCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdminProductDetail extends AdminProductListItem {
  description: string;
  tags: string[];
  images: ProductImageDTO[];
  /** Sellable options (Phase 13); empty = single-SKU product. */
  variants: ProductVariantView[];
  /** SEO overrides; absent = fall back to name / description. */
  seo?: { title?: string; description?: string };
  lowStockThreshold: number;
}

/** A variant row as the product form renders it (id is stable across saves). */
export interface ProductVariantView {
  id: string;
  label: string;
  sku?: string;
  price: number;
  compareAtPrice?: number;
  stock: number;
  isActive: boolean;
}

interface AdminRelations {
  categories: Map<string, RelationRef>;
  brands: Map<string, RelationRef>;
  imagesByProduct: Map<string, ProductImageDTO[]>;
}

/**
 * Loads categories, brands (including inactive ones — the dashboard must
 * show the true label) and image metadata in exactly three queries.
 */
async function loadAdminRelations(docs: ProductSchemaType[]): Promise<AdminRelations> {
  const relations: AdminRelations = {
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

function toListItem(
  doc: ProductSchemaType,
  relations: AdminRelations,
): AdminProductListItem {
  const id = doc._id.toString();
  const images = relations.imagesByProduct.get(id) ?? [];

  return {
    id,
    name: doc.name,
    slug: doc.slug,
    status: doc.status,
    publishAt: doc.publishAt ?? null,
    approval: {
      status: doc.approval?.status ?? "approved",
      note: doc.approval?.note,
      at: doc.approval?.at ?? null,
    },
    price: doc.price,
    compareAtPrice: doc.compareAtPrice ?? undefined,
    stock: doc.stock,
    isFeatured: doc.isFeatured,
    sku: doc.sku ?? undefined,
    soldCount: doc.soldCount,
    category: doc.category
      ? relations.categories.get(doc.category.toString()) ?? null
      : null,
    brand: doc.brand ? relations.brands.get(doc.brand.toString()) ?? null : null,
    image: images[0] ?? null,
    imageCount: images.length,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/** Maps an embedded variant row to the shape the product form edits. */
function toVariantView(variant: ProductVariant): ProductVariantView {
  return {
    id: variant._id.toString(),
    label: variant.label,
    sku: variant.sku ?? undefined,
    price: variant.price,
    compareAtPrice: variant.compareAtPrice ?? undefined,
    stock: variant.stock,
    isActive: variant.isActive,
  };
}

function toDetail(
  doc: ProductSchemaType,
  relations: AdminRelations,
): AdminProductDetail {
  const id = doc._id.toString();
  return {
    ...toListItem(doc, relations),
    description: doc.description,
    tags: doc.tags ?? [],
    images: relations.imagesByProduct.get(id) ?? [],
    variants: (doc.variants ?? []).map(toVariantView),
    seo: normalizeSeo(doc.seo),
    lowStockThreshold: doc.lowStockThreshold ?? 5,
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ADMIN_SORTS: Record<ListAdminProductsQuery["sort"], Record<string, 1 | -1>> = {
  updated: { updatedAt: -1, _id: -1 },
  recent: { createdAt: -1, _id: -1 },
  name: { name: 1, _id: 1 },
  price: { price: -1, _id: -1 },
};

/** Paged product list across every status, for the dashboard table. */
export async function listProductsAdmin(
  query: ListAdminProductsQuery,
): Promise<{ items: AdminProductListItem[]; meta: PaginationMeta }> {
  await connectDB();

  const filter: QueryFilter<ProductSchemaType> = {};

  if (query.q) {
    const pattern = escapeRegex(query.q);
    filter.$or = [
      { name: { $regex: pattern, $options: "i" } },
      { slug: { $regex: pattern, $options: "i" } },
      { sku: { $regex: pattern, $options: "i" } },
    ];
  }

  if (query.status !== "all") filter.status = query.status;

  // Unknown filter slugs yield an empty page rather than an error.
  if (query.category) {
    const category = await Category.findOne({ slug: query.category }).select("_id").lean();
    if (!category) {
      return { items: [], meta: buildPaginationMeta(query.page, query.limit, 0) };
    }
    filter.category = category._id;
  }
  if (query.brand) {
    const brand = await Brand.findOne({ slug: query.brand }).select("_id").lean();
    if (!brand) {
      return { items: [], meta: buildPaginationMeta(query.page, query.limit, 0) };
    }
    filter.brand = brand._id;
  }

  const [docs, total] = await Promise.all([
    Product.find(filter)
      .sort(ADMIN_SORTS[query.sort])
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Product.countDocuments(filter),
  ]);

  const relations = await loadAdminRelations(docs);

  return {
    items: docs.map((doc) => toListItem(doc, relations)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/** Single product by id (any status) with all images, or `null`. */
export async function getProductAdmin(id: string): Promise<AdminProductDetail | null> {
  await connectDB();

  const doc = await Product.findById(id).lean();
  if (!doc) return null;

  const relations = await loadAdminRelations([doc]);
  return toDetail(doc, relations);
}

/** An explicit slug must be free; a derived one is uniquified with a suffix. */
async function ensureSlugAvailable(slug: string): Promise<void> {
  const existing = await Product.findOne({ slug }).select("_id").lean();
  if (existing) {
    throw new ConflictError(`A product with the slug "${slug}" already exists`);
  }
}

/**
 * Scheduled publishing (S2) only ever moves a *draft* forward, and only
 * into the future: a past time would publish on the very next storefront
 * read, which is indistinguishable from "publish now" and hides the real
 * intent. The schema enforces the same rules at the API boundary; this
 * re-checks them for direct service callers (and update, where the
 * stored status is only known here).
 */
function assertSchedule(publishAt: Date, status: ProductStatus): void {
  if (status !== "draft") {
    throw new BadRequestError("Scheduled publishing only applies to draft products", [
      { path: "publishAt", message: "Scheduled publishing only applies to draft products" },
    ]);
  }
  if (publishAt.getTime() <= Date.now()) {
    throw new BadRequestError("Scheduled publish time must be in the future", [
      { path: "publishAt", message: "Scheduled publish time must be in the future" },
    ]);
  }
}

/**
 * Maps validated variant input onto embedded sub-documents.
 *
 * A sent `id` is preserved (the cart line and the order snapshot point at
 * it); rows without one are brand new and get a fresh ObjectId. Anything
 * the client does not send is simply absent from the array — the update
 * path replaces the whole list, so an omitted row is a deleted row.
 */
function toVariantDocs(input: readonly ProductVariantInput[]): ProductVariant[] {
  return input.map((variant) => ({
    _id: variant.id ? new Types.ObjectId(variant.id) : new Types.ObjectId(),
    label: variant.label,
    ...(variant.sku ? { sku: variant.sku } : {}),
    price: variant.price,
    ...(variant.compareAtPrice !== undefined
      ? { compareAtPrice: variant.compareAtPrice }
      : {}),
    stock: variant.stock,
    isActive: variant.isActive,
  }));
}

/** Stable serialisation used to decide whether a variant list changed. */
function canonicalVariants(variants: readonly ProductVariant[]): string {
  return JSON.stringify(
    variants.map((variant) => [
      variant._id.toString(),
      variant.label,
      variant.sku ?? null,
      variant.price,
      variant.compareAtPrice ?? null,
      variant.stock,
      variant.isActive,
    ]),
  );
}

/* ------------------------------------------------------------------ */
/* Inventory ledger (Phase 14 — §8)                                    */
/* ------------------------------------------------------------------ */

/** One sellable stock pool: `key === ""` is the single-SKU product pool. */
interface StockPool {
  stock: number;
  label?: string;
}

/**
 * The pools a product's stock lives in right now.
 *
 * A product with options has *only* option pools — the product-level
 * rollup is derived from them and logging it too would double count
 * every sale. A single-SKU product has exactly one pool (`""`).
 * Conversions (adding/clearing the option list) therefore show up as
 * pools appearing and disappearing, which is exactly what happened.
 */
function snapshotPools(doc: ProductSchemaType): Map<string, StockPool> {
  const pools = new Map<string, StockPool>();
  const variants = doc.variants ?? [];
  if (variants.length > 0) {
    for (const variant of variants) {
      pools.set(variant._id.toString(), { stock: variant.stock, label: variant.label });
    }
  } else {
    pools.set("", { stock: doc.stock });
  }
  return pools;
}

/**
 * Appends one `adjustment` row per pool whose stock actually moved
 * between `before` and the saved `doc` (best-effort — the edit itself
 * already committed). Zero deltas, label-only edits and price changes
 * produce no rows, so the ledger never lies about *why* stock moved.
 */
async function recordStockAdjustments(
  before: Map<string, StockPool>,
  doc: ProductSchemaType,
  actor: AuthContext,
  reason: string,
): Promise<void> {
  const after = snapshotPools(doc);
  const productId = doc._id.toString();

  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const prev = before.get(key)?.stock ?? 0;
    const next = after.get(key)?.stock ?? 0;
    const delta = next - prev;
    if (delta === 0) continue;

    const label =
      after.get(key)?.label ?? before.get(key)?.label ?? undefined;
    await recordMovementSafe({
      product: productId,
      ...(key ? { variantId: key, ...(label ? { variantLabel: label } : {}) } : {}),
      type: "adjustment",
      delta,
      stockAfter: next,
      reason,
      actor: { id: actor.id, name: actor.name },
    });
  }
}

async function deriveUniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  let candidate = base;

  for (let attempt = 2; attempt <= 100; attempt += 1) {
    const taken = await Product.exists({ slug: candidate });
    if (!taken) return candidate;
    candidate = `${base}-${attempt}`;
  }

  // Pathological case: 100 siblings with the same name.
  return `${base}-${Date.now().toString(36)}`;
}

async function assertCategory(categoryId: string): Promise<void> {
  const exists = await Category.exists({ _id: categoryId });
  if (!exists) throw new BadRequestError("The selected category does not exist");
}

async function assertBrand(brandId: string): Promise<void> {
  const exists = await Brand.exists({ _id: brandId });
  if (!exists) throw new BadRequestError("The selected brand does not exist");
}

async function hydrateById(id: string): Promise<AdminProductDetail> {
  const detail = await getProductAdmin(id);
  if (!detail) throw new NotFoundError("Product");
  return detail;
}

export async function createProduct(
  input: CreateProductInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<AdminProductDetail> {
  await connectDB();

  await assertCategory(input.category);
  if (input.brand) await assertBrand(input.brand);
  if (input.publishAt !== undefined) assertSchedule(input.publishAt, input.status);

  // S3 approval gate: only approve-holders (Super Admin included — the
  // check bypasses by role) create products that are publishable straight
  // away; everyone else starts at `pending` and needs a reviewer.
  const approvalStatus: ProductApprovalStatus = hasPermission(
    actor.role,
    actor.permissions,
    "products",
    "approve",
  )
    ? "approved"
    : "pending";
  if (input.status === "published" && approvalStatus !== "approved") {
    throw new ForbiddenError(
      "Products must be approved before they can be published — create it as a draft and submit it for approval",
    );
  }

  // Explicit slug → hard conflict; derived slug → silently uniquified.
  const slug = input.slug ?? (await deriveUniqueSlug(input.name));
  if (input.slug) await ensureSlugAvailable(input.slug);

  // Phase 13: a non-empty variant list owns the product's money/stock —
  // the form's price/stock boxes are read-only in that mode and the
  // derived values are what every listing query will see.
  const variants = toVariantDocs(input.variants ?? []);
  const derived = deriveFromVariants(variants);

  let doc: ProductSchemaType;
  try {
    doc = await Product.create({
      name: input.name,
      slug,
      description: input.description,
      category: input.category,
      brand: input.brand,
      sku: input.sku || undefined,
      price: derived ? derived.price : input.price,
      compareAtPrice: derived ? derived.compareAtPrice : input.compareAtPrice,
      stock: derived ? derived.stock : input.stock,
      tags: input.tags,
      status: input.status,
      publishAt: input.publishAt ?? null,
      approval: { status: approvalStatus, by: actor.id, at: new Date() },
      isFeatured: input.isFeatured,
      variants,
      seo: normalizeSeo(input.seo),
      lowStockThreshold: input.lowStockThreshold,
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ConflictError(
        input.sku
          ? `A product with the SKU "${input.sku}" already exists`
          : `A product with the slug "${slug}" already exists`,
      );
    }
    throw error;
  }

  const id = doc._id.toString();

  // Ledger (Phase 14): the opening balance — without it the first
  // `sale` row would have nothing to reconcile against.
  await recordStockAdjustments(new Map(), doc, actor, "Opening stock");

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "created",
    module: "products",
    targetId: id,
    targetModel: "Product",
    description: `Created product ${doc.name}`,
    metadata: { slug, status: doc.status, price: doc.price },
    ...requestMeta,
  });

  // Version history: the first row captures every snapshot field.
  const snapshot = snapshotOfProduct(doc);
  await recordProductVersion({
    productId: id,
    changeType: "created",
    changedFields: Object.keys(snapshot),
    changedBy: actor.id,
    snapshot,
  });

  return hydrateById(id);
}

export async function updateProduct(
  id: string,
  input: UpdateProductInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<AdminProductDetail> {
  await connectDB();

  const doc = await Product.findById(id);
  if (!doc) throw new NotFoundError("Product");

  // Phase 14: stock pools as they are *before* this edit — compared
  // against the saved result after the write, so only pools that
  // really moved get a ledger row.
  const poolsBefore = snapshotPools(doc);

  if (input.category !== undefined) await assertCategory(input.category);
  if (input.brand !== undefined) await assertBrand(input.brand);

  if (input.slug !== undefined && input.slug !== doc.slug) {
    await ensureSlugAvailable(input.slug);
  }

  // Phase 13: a variant list (when sent) owns the money/stock fields, so
  // the single-SKU cross-field check below only runs for classic
  // products — each variant already carries its own compare-at rule in
  // the Zod schema, and `deriveFromVariants()` never emits a
  // compare-at at or below the derived price.
  const nextVariants =
    input.variants !== undefined ? toVariantDocs(input.variants) : undefined;
  const derived =
    nextVariants !== undefined ? deriveFromVariants(nextVariants) ?? undefined : undefined;

  if (derived === undefined) {
    // Cross-field check against the *final* values, not just this payload.
    const finalPrice = input.price ?? doc.price;
    const finalCompareAt = input.clearCompareAtPrice
      ? undefined
      : (input.compareAtPrice ?? doc.compareAtPrice);
    if (finalCompareAt !== undefined && finalCompareAt <= finalPrice) {
      throw new BadRequestError("Compare-at price must be higher than the selling price", [
        { path: "compareAtPrice", message: "Compare-at price must be higher than the selling price" },
      ]);
    }
  }

  // Scheduling needs the *stored* status (the schema can't see it).
  if (input.publishAt !== undefined) assertSchedule(input.publishAt, doc.status);

  const changedFields: string[] = [];

  if (input.name !== undefined && input.name !== doc.name) {
    doc.name = input.name;
    changedFields.push("name");
  }
  if (input.slug !== undefined && input.slug !== doc.slug) {
    doc.slug = input.slug;
    changedFields.push("slug");
  }
  if (input.description !== undefined && input.description !== doc.description) {
    doc.description = input.description;
    changedFields.push("description");
  }
  if (input.category !== undefined && input.category !== doc.category?.toString()) {
    doc.category = new Types.ObjectId(input.category);
    changedFields.push("category");
  }
  if (input.clearBrand && doc.brand !== undefined) {
    doc.brand = undefined;
    changedFields.push("brand");
  } else if (input.brand !== undefined && input.brand !== doc.brand?.toString()) {
    doc.brand = new Types.ObjectId(input.brand);
    changedFields.push("brand");
  }
  if (input.clearSku && doc.sku !== undefined) {
    doc.sku = undefined;
    changedFields.push("sku");
  } else if (input.sku !== undefined && input.sku !== (doc.sku ?? "")) {
    doc.sku = input.sku;
    changedFields.push("sku");
  }
  // --- Phase 13: variants + the fields they derive -------------------
  if (nextVariants !== undefined) {
    const before = canonicalVariants(doc.variants ?? []);
    if (canonicalVariants(nextVariants) !== before) {
      doc.variants = nextVariants;
      changedFields.push("variants");
    }
  }

  const targetPrice = derived ? derived.price : input.price;
  if (targetPrice !== undefined && targetPrice !== doc.price) {
    doc.price = targetPrice;
    changedFields.push("price");
  }

  if (derived !== undefined) {
    // Derived mode: the block mirrors the active variants exactly, so a
    // missing compare-at actively clears a stale one.
    if (derived.compareAtPrice === undefined) {
      if (doc.compareAtPrice !== undefined) {
        doc.compareAtPrice = undefined;
        changedFields.push("compareAtPrice");
      }
    } else if (derived.compareAtPrice !== doc.compareAtPrice) {
      doc.compareAtPrice = derived.compareAtPrice;
      changedFields.push("compareAtPrice");
    }
  } else if (input.clearCompareAtPrice && doc.compareAtPrice !== undefined) {
    doc.compareAtPrice = undefined;
    changedFields.push("compareAtPrice");
  } else if (
    input.compareAtPrice !== undefined &&
    input.compareAtPrice !== doc.compareAtPrice
  ) {
    doc.compareAtPrice = input.compareAtPrice;
    changedFields.push("compareAtPrice");
  }

  const targetStock = derived ? derived.stock : input.stock;
  if (targetStock !== undefined && targetStock !== doc.stock) {
    doc.stock = targetStock;
    changedFields.push("stock");
  }

  if (input.seo !== undefined) {
    const nextSeo = normalizeSeo(input.seo);
    if (JSON.stringify(normalizeSeo(doc.seo) ?? null) !== JSON.stringify(nextSeo ?? null)) {
      doc.seo = nextSeo;
      changedFields.push("seo");
    }
  }

  if (
    input.lowStockThreshold !== undefined &&
    input.lowStockThreshold !== doc.lowStockThreshold
  ) {
    doc.lowStockThreshold = input.lowStockThreshold;
    changedFields.push("lowStockThreshold");
  }
  if (input.tags !== undefined) {
    const next = [...new Set(input.tags)];
    if (next.join("\u0000") !== (doc.tags ?? []).join("\u0000")) {
      doc.tags = next;
      changedFields.push("tags");
    }
  }
  if (input.isFeatured !== undefined && input.isFeatured !== doc.isFeatured) {
    doc.isFeatured = input.isFeatured;
    changedFields.push("isFeatured");
  }
  if (input.clearSchedule && doc.publishAt) {
    doc.publishAt = null;
    changedFields.push("publishAt");
  } else if (
    input.publishAt !== undefined &&
    input.publishAt.getTime() !== doc.publishAt?.getTime()
  ) {
    doc.publishAt = input.publishAt;
    changedFields.push("publishAt");
  }

  if (changedFields.length === 0) return hydrateById(id);

  try {
    await doc.save();
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ConflictError(
        input.sku
          ? `A product with the SKU "${input.sku}" already exists`
          : `A product with the slug "${doc.slug}" already exists`,
      );
    }
    throw error;
  }

  // Ledger (Phase 14): one row per pool whose stock moved — a manual
  // single-SKU edit, a per-option edit, or options added/removed with
  // the list. Label/price/SEO-only edits never reach this branch.
  if (changedFields.includes("variants") || changedFields.includes("stock")) {
    await recordStockAdjustments(
      poolsBefore,
      doc,
      actor,
      changedFields.includes("variants") ? "Variant list edited" : "Manual stock edit",
    );
  }

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "updated",
    module: "products",
    targetId: id,
    targetModel: "Product",
    description: `Updated product ${doc.name}`,
    metadata: { fields: changedFields },
    ...requestMeta,
  });

  // Version history: only real changes produce a row (a no-op update
  // returns before the save above and never reaches this point).
  await recordProductVersion({
    productId: id,
    changeType: "updated",
    changedFields,
    changedBy: actor.id,
    snapshot: snapshotOfProduct(doc),
  });

  return hydrateById(id);
}

/**
 * Moves a product between draft / published / archived.
 * Route-level guard: requires the `products:publish` permission.
 */
export async function setProductStatus(
  id: string,
  status: ProductStatus,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<AdminProductDetail> {
  await connectDB();

  const doc = await Product.findById(id);
  if (!doc) throw new NotFoundError("Product");

  const previous = doc.status;
  if (previous !== status) {
    // S3 publish gate: only approved products go live — unless the actor
    // holds `products:approve` (they could approve it first anyway, so
    // making them click twice would be theatre, not security).
    if (
      status === "published" &&
      (doc.approval?.status ?? "approved") !== "approved" &&
      !hasPermission(actor.role, actor.permissions, "products", "approve")
    ) {
      throw new ForbiddenError(
        "This product has not been approved yet — a reviewer must approve it before it can be published",
      );
    }

    doc.status = status;
    // Any manual status change cancels a pending schedule (S2): the
    // operator is deciding the product's visibility right now, so a
    // lingering publishAt must not surprise them later.
    const hadSchedule = Boolean(doc.publishAt);
    if (hadSchedule) doc.publishAt = null;
    await doc.save();

    await recordActivity({
      actor: actor.id,
      actorRole: actor.role,
      action: "status_changed",
      module: "products",
      targetId: id,
      targetModel: "Product",
      description: `Changed status of ${doc.name}: ${previous} → ${status}`,
      metadata: { from: previous, to: status, ...(hadSchedule ? { scheduleCleared: true } : {}) },
      ...requestMeta,
    });

    // Version history: the snapshot records the new status; the previous
    // version still holds the old one.
    await recordProductVersion({
      productId: id,
      changeType: "status_changed",
      changedFields: hadSchedule ? ["status", "publishAt"] : ["status"],
      changedBy: actor.id,
      snapshot: snapshotOfProduct(doc),
    });
  }

  return hydrateById(id);
}

/* ------------------------------------------------------------------ */
/* Approval workflow (S3)                                              */
/* ------------------------------------------------------------------ */

export interface ApprovalResult {
  status: ProductApprovalStatus;
  note?: string;
}

/**
 * Moves a product through the approval workflow:
 *
 *   rejected --submit--> pending --approve--> approved
 *                             └----reject--→ rejected (note required)
 *
 * `approved` survives edits — content changes never silently re-open or
 * keep review state; only the creator's explicit resubmit (after a
 * rejection) returns the product to `pending`. Route-level guards:
 * `submit` requires `products:update`, `approve`/`reject` require the
 * separate `products:approve`.
 */
export async function setProductApproval(
  id: string,
  action: ApprovalActionInput["action"],
  note: string | undefined,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<ApprovalResult> {
  await connectDB();

  // The schema enforces this at the API boundary; keep the rule next to
  // the transition for direct service callers too.
  if (action === "reject" && !note) {
    throw new BadRequestError("A rejection must include a note", [
      { path: "note", message: "A rejection must explain why — add a note" },
    ]);
  }

  const doc = await Product.findById(id);
  if (!doc) throw new NotFoundError("Product");

  const current = doc.approval?.status ?? "approved";
  const allowedFrom: Record<ApprovalActionInput["action"], ProductApprovalStatus[]> = {
    submit: ["rejected"],
    approve: ["pending"],
    reject: ["pending"],
  };
  const nextState: Record<ApprovalActionInput["action"], ProductApprovalStatus> = {
    submit: "pending",
    approve: "approved",
    reject: "rejected",
  };

  if (!allowedFrom[action].includes(current)) {
    throw new BadRequestError(`Cannot ${action} a product that is ${current}`, [
      { path: "action", message: `Cannot ${action} a product that is ${current}` },
    ]);
  }

  doc.approval = {
    status: nextState[action],
    by: new Types.ObjectId(actor.id),
    at: new Date(),
    // Explicit: a submit/approve without a note clears a stale one —
    // the note always describes the *current* state (history keeps the
    // rest, in the activity log).
    note,
  };
  await doc.save();

  const activityAction =
    action === "submit" ? "submitted" : action === "approve" ? "approved" : "rejected";
  const description =
    action === "submit"
      ? `Resubmitted product ${doc.name} for approval`
      : action === "approve"
        ? `Approved product ${doc.name}`
        : `Rejected product ${doc.name}`;

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: activityAction,
    module: "products",
    targetId: id,
    targetModel: "Product",
    description,
    metadata: { approval: nextState[action], ...(note ? { note } : {}) },
    ...requestMeta,
  });

  return { status: nextState[action], note };
}

/** Hard-deletes a product together with its images. */
export async function deleteProduct(
  id: string,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<{ deleted: true; imagesRemoved: number }> {
  await connectDB();

  const doc = await Product.findById(id).lean();
  if (!doc) throw new NotFoundError("Product");

  const imagesRemoved = await ProductImage.deleteMany({ product: id }).then(
    (result) => result.deletedCount,
  );
  await Product.deleteOne({ _id: id });

  // Fire-and-forget: a deleted product must not linger in anyone's cart.
  // (A *status* change needs no purge — hydration flags unpublished
  // lines as unavailable instead of dropping them silently.)
  void purgeProductFromCarts(id).catch((error: unknown) => {
    console.error("[cart] Failed to purge deleted product from carts:", error);
  });

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "deleted",
    module: "products",
    targetId: id,
    targetModel: "Product",
    description: `Deleted product ${doc.name}`,
    metadata: { slug: doc.slug, imagesRemoved },
    ...requestMeta,
  });

  return { deleted: true, imagesRemoved };
}

/* ------------------------------------------------------------------ */
/* Form options                                                        */
/* ------------------------------------------------------------------ */

export interface TaxonomyOption {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
}

/**
 * Every category and brand for the dashboard's selects.
 *
 * Inactive rows are included on purpose: editing an existing product must
 * keep showing its current (possibly deactivated) category, and the
 * dashboard is the only place where inactive taxonomy is meaningful —
 * the storefront keeps filtering them out.
 */
export async function loadProductFormOptions(): Promise<{
  categories: TaxonomyOption[];
  brands: TaxonomyOption[];
}> {
  await connectDB();

  const [categories, brands] = await Promise.all([
    Category.find()
      .select("name slug isActive")
      .sort({ sortOrder: 1, name: 1 })
      .lean(),
    Brand.find().select("name slug isActive").sort({ name: 1 }).lean(),
  ]);

  const toOption = (doc: { _id: { toString(): string }; name: string; slug: string; isActive: boolean }): TaxonomyOption => ({
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    isActive: doc.isActive,
  });

  return {
    categories: categories.map(toOption),
    brands: brands.map(toOption),
  };
}

/* ------------------------------------------------------------------ */
/* Images                                                               */
/* ------------------------------------------------------------------ */

export interface AddImageInput {
  buffer: Buffer;
  /** Original client file name (extension check). */
  fileName?: string | null;
  /** Client-declared MIME type (cross-checked against the bytes). */
  mimeType?: string | null;
  alt?: string | null;
}

/**
 * Validates and stores a product image.
 *
 * The bytes are sniffed server-side (magic bytes + parsed dimensions) —
 * neither the declared content type nor the extension is trusted.
 */
export async function addProductImage(
  productId: string,
  input: AddImageInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<ProductImageDTO> {
  await connectDB();

  const product = await Product.findById(productId).lean();
  if (!product) throw new NotFoundError("Product");

  const validation = validateImageBuffer(input.buffer, input.mimeType, input.fileName);
  if (!validation.ok) throw new BadRequestError(validation.reason);

  const existing = await ProductImage.countDocuments({ product: productId });
  if (existing >= IMAGE_UPLOAD.MAX_IMAGES_PER_PRODUCT) {
    throw new ConflictError(
      `A product can have at most ${IMAGE_UPLOAD.MAX_IMAGES_PER_PRODUCT} images`,
    );
  }

  const sortOrder = await ProductImage.findOne({ product: productId })
    .sort({ sortOrder: -1 })
    .select("sortOrder")
    .lean()
    .then((doc) => (doc ? doc.sortOrder + 1 : 0));

  const image = await ProductImage.create({
    product: productId,
    alt: input.alt?.trim() || `${product.name} photo ${existing + 1}`,
    sortOrder,
    contentType: validation.info.contentType,
    width: validation.info.width,
    height: validation.info.height,
    data: input.buffer,
    sizeBytes: input.buffer.byteLength,
  });

  const dto = toImageDTO(image);

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "image_added",
    module: "products",
    targetId: productId,
    targetModel: "Product",
    description: `Added image to ${product.name}`,
    metadata: { imageId: dto.id, contentType: validation.info.contentType },
    ...requestMeta,
  });

  return dto;
}

export async function updateProductImage(
  productId: string,
  imageId: string,
  input: UpdateImageInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<ProductImageDTO> {
  await connectDB();

  const image = await ProductImage.findOne({ _id: imageId, product: productId });
  if (!image) throw new NotFoundError("Image");

  const changedFields: string[] = [];

  if (input.alt !== undefined && input.alt !== image.alt) {
    image.alt = input.alt;
    changedFields.push("alt");
  }
  if (input.sortOrder !== undefined && input.sortOrder !== image.sortOrder) {
    image.sortOrder = input.sortOrder;
    changedFields.push("sortOrder");
  }

  if (changedFields.length === 0) return toImageDTO(image);

  await image.save();

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "image_updated",
    module: "products",
    targetId: productId,
    targetModel: "Product",
    description: `Updated image ${imageId} on product`,
    metadata: { imageId, fields: changedFields },
    ...requestMeta,
  });

  return toImageDTO(image);
}

export async function removeProductImage(
  productId: string,
  imageId: string,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<{ deleted: true }> {
  await connectDB();

  const [image, product] = await Promise.all([
    ProductImage.findOne({ _id: imageId, product: productId }).lean(),
    Product.findById(productId).select("name").lean(),
  ]);
  if (!image || !product) throw new NotFoundError("Image");

  await ProductImage.deleteOne({ _id: imageId });

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "image_removed",
    module: "products",
    targetId: productId,
    targetModel: "Product",
    description: `Removed an image from ${product.name}`,
    metadata: { imageId },
    ...requestMeta,
  });

  return { deleted: true };
}
