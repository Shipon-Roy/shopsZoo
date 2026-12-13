import { Schema, model, models, type Model, type Types } from "mongoose";

/**
 * Product category — a parent/child taxonomy used by the storefront
 * navigation and by the dashboard's category management (Phase 4;
 * hierarchy added in Phase 13).
 *
 * Depth is unlimited; the service walks `parent` links to reject cycles
 * and to collect a subtree, so no denormalised path has to be maintained.
 */
export interface CategorySchemaType {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  /** Top-level categories have no parent (null). */
  parent?: Types.ObjectId | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const CategorySchema = new Schema<CategorySchemaType>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 100,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    /** Parent category; `null`/absent = a top-level (nav) category. */
    parent: {
      type: Schema.Types.ObjectId,
      ref: "Category",
      default: null,
    },
    /** Inactive categories disappear from the storefront immediately. */
    isActive: {
      type: Boolean,
      default: true,
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

CategorySchema.index({ isActive: 1, sortOrder: 1 });
// Sub-category listing: {parent: X, isActive: true, sortOrder: 1}.
CategorySchema.index({ parent: 1, isActive: 1, sortOrder: 1 });

export type CategoryDoc = CategorySchemaType;

export const Category: Model<CategorySchemaType> =
  models.Category ?? model<CategorySchemaType>("Category", CategorySchema);
