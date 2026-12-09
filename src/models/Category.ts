import { Schema, model, models, type Model, type Types } from "mongoose";

/**
 * Product category — a flat, single-level taxonomy used by the storefront
 * navigation and by the dashboard's category management (Phase 4).
 */
export interface CategorySchemaType {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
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

export type CategoryDoc = CategorySchemaType;

export const Category: Model<CategorySchemaType> =
  models.Category ?? model<CategorySchemaType>("Category", CategorySchema);
