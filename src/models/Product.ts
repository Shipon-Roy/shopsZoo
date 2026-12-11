import { Schema, model, models, type Model, type Types } from "mongoose";

import { PRODUCT_STATUSES, type ProductStatus } from "@/config/constants";

// Re-exported from config so the model, API schemas and UI share one list.
export const PRODUCT_STATUS = PRODUCT_STATUSES;
export type { ProductStatus };

/** Approval workflow states (Phase 9, S3). */
export const PRODUCT_APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;
export type ProductApprovalStatus = (typeof PRODUCT_APPROVAL_STATUSES)[number];

export interface ProductApproval {
  status: ProductApprovalStatus;
  /** Reviewer who approved/rejected (absent on legacy rows). */
  by?: Types.ObjectId;
  /** When the current state was entered. */
  at?: Date;
  /** Reviewer's note — required on rejection, optional on approval. */
  note?: string;
}

/**
 * A sellable product.
 *
 * Storefront rules enforced by this schema + the services:
 * - only `status: "published"` products are visible to customers;
 * - money is stored as a plain number in the store currency (BDT) and is
 *   always rendered through `formatPrice()` so formatting stays consistent;
 * - `rating` is a denormalised rollup maintained by the review service
 *   (Phase 6); products without approved reviews read 0/0 and the rating
 *   filter simply matches nothing, which is the honest result.
 * - `soldCount` powers the "popular" sort and is updated by order flows.
 */
export interface ProductSchemaType {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description: string;
  brand?: Types.ObjectId;
  category: Types.ObjectId;
  sku?: string;
  price: number;
  compareAtPrice?: number;
  stock: number;
  tags: string[];
  status: ProductStatus;
  /**
   * Scheduled publish time (Phase 9, S2): a draft with a `publishAt`
   * in the past publishes itself on the next storefront read. Null =
   * not scheduled; any manual status change clears it.
   */
  publishAt: Date | null;
  /**
   * Content approval state (Phase 9, S3). Defaults to `approved` so
   * legacy products stay publishable; the create hook sets `pending`
   * for moderator creations.
   */
  approval: ProductApproval;
  isFeatured: boolean;
  rating: { average: number; count: number };
  soldCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const ProductSchema = new Schema<ProductSchemaType>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 220,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 8000,
    },
    brand: {
      type: Schema.Types.ObjectId,
      ref: "Brand",
    },
    category: {
      type: Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },
    /** Optional stock-keeping unit; sparse-unique so products may omit it. */
    sku: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 64,
      sparse: true,
      unique: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    /** Original price for showing a strikethrough/discount (MRP). */
    compareAtPrice: {
      type: Number,
      min: 0,
    },
    stock: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    tags: {
      type: [String],
      default: [],
      trim: true,
    },
    status: {
      type: String,
      enum: PRODUCT_STATUS,
      default: "draft",
    },
    /**
     * Scheduled publish time: null (default) = no schedule. A draft
     * whose time has come flips to `published` on the next storefront
     * read (`flipDuePublishes` in products.service) — there is no cron,
     * the storefront itself is the scheduler.
     */
    publishAt: {
      type: Date,
      default: null,
    },
    /**
     * Content approval (S3): `approved` is the schema default so rows
     * created before Phase 9 (and the Super Admin's own creations)
     * stay publishable; `createProduct` explicitly starts moderator
     * creations at `pending`.
     */
    approval: {
      type: new Schema(
        {
          status: {
            type: String,
            enum: PRODUCT_APPROVAL_STATUSES,
            default: "approved",
          },
          by: { type: Schema.Types.ObjectId, ref: "User" },
          at: { type: Date },
          note: { type: String, trim: true },
        },
        { _id: false, versionKey: false },
      ),
      default: () => ({ status: "approved" }),
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    /** Denormalised review rollup — maintained from Phase 6 onwards. */
    rating: {
      type: new Schema(
        {
          average: { type: Number, default: 0, min: 0, max: 5 },
          count: { type: Number, default: 0, min: 0 },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    soldCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// Storefront query paths (all scoped by status where it matters).
ProductSchema.index({ status: 1, createdAt: -1 });
ProductSchema.index({ status: 1, price: 1 });
ProductSchema.index({ status: 1, soldCount: -1 });
ProductSchema.index({ status: 1, isFeatured: 1 });
// The due-schedule lookup in flipDuePublishes: {status:"draft", publishAt:{$lte:now}}.
ProductSchema.index({ status: 1, publishAt: 1 });
ProductSchema.index({ category: 1, status: 1 });
ProductSchema.index({ brand: 1, status: 1 });

export type ProductDoc = ProductSchemaType;

export const Product: Model<ProductSchemaType> =
  models.Product ?? model<ProductSchemaType>("Product", ProductSchema);
