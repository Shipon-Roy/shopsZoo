import { Schema, model, models, type InferSchemaType, type Model, type Types } from "mongoose";

import { PRODUCT_STATUSES, type ProductStatus } from "@/config/constants";

/**
 * Append-only version row for a product (Phase 9).
 *
 * Every create, edit, status change and restore writes exactly one row
 * holding the *full* snapshot of the product at that moment — not a diff —
 * so any historical state can be restored without replaying edits. Rows
 * are never updated or deleted: history is only ever appended, and
 * "restore" itself creates a new row instead of rewriting old ones.
 *
 * `changedBy` is null for system-generated rows (scheduled publishing's
 * automatic draft → published flip, S2).
 */
export interface ProductVersionSnapshot {
  name: string;
  slug: string;
  description: string;
  category: Types.ObjectId;
  brand?: Types.ObjectId;
  sku?: string;
  price: number;
  compareAtPrice?: number;
  stock: number;
  tags: string[];
  isFeatured: boolean;
  status: ProductStatus;
  /** SEO overrides (Phase 13); absent = fall back to name/description. */
  seo?: { title?: string; description?: string };
  lowStockThreshold: number;
}

const ProductVersionSnapshotSchema = new Schema<ProductVersionSnapshot>(
  {
    name: { type: String, required: true },
    slug: { type: String, required: true },
    description: { type: String, required: true },
    category: { type: Schema.Types.ObjectId, ref: "Category", required: true },
    brand: { type: Schema.Types.ObjectId, ref: "Brand" },
    sku: { type: String },
    price: { type: Number, required: true },
    compareAtPrice: { type: Number },
    stock: { type: Number, required: true },
    tags: { type: [String], default: [] },
    isFeatured: { type: Boolean, default: false },
    status: { type: String, enum: PRODUCT_STATUSES, required: true },
    seo: {
      type: new Schema(
        {
          title: { type: String, trim: true, maxlength: 70 },
          description: { type: String, trim: true, maxlength: 160 },
        },
        { _id: false, versionKey: false },
      ),
      default: undefined,
    },
    // Defaulted (not required) so version rows written before Phase 13
    // still validate; the service coalesces to 5 on read and on restore.
    lowStockThreshold: { type: Number, default: 5, min: 0, max: 1000 },
  },
  { _id: false, versionKey: false },
);

const ProductVersionSchema = new Schema(
  {
    product: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    /** Per-product sequence: 1, 2, 3 … assigned by the service (max + 1). */
    version: {
      type: Number,
      required: true,
      min: 1,
    },
    changeType: {
      type: String,
      enum: ["created", "updated", "status_changed", "restored"],
      required: true,
    },
    /** Snapshot fields that differed from the previous version. */
    changedFields: {
      type: [String],
      default: [],
    },
    snapshot: {
      type: ProductVersionSnapshotSchema,
      required: true,
    },
    /** Null for system rows (scheduled publishing, S2). */
    changedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    note: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// One row per (product, version) — the uniqueness backstop for the
// max + 1 sequence, and the exact order the history list sorts by.
ProductVersionSchema.index({ product: 1, version: -1 }, { unique: true });

export type ProductVersionSchemaType = InferSchemaType<typeof ProductVersionSchema>;

export const ProductVersion: Model<ProductVersionSchemaType> =
  (models.ProductVersion as Model<ProductVersionSchemaType>) ??
  model<ProductVersionSchemaType>("ProductVersion", ProductVersionSchema);
