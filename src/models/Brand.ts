import { Schema, model, models, type Model, type Types } from "mongoose";

/** Product brand (e.g. "Samsung", "Bata"). Optional on a product. */
export interface BrandSchemaType {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const BrandSchema = new Schema<BrandSchemaType>(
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
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

BrandSchema.index({ isActive: 1, name: 1 });

export type BrandDoc = BrandSchemaType;

export const Brand: Model<BrandSchemaType> =
  models.Brand ?? model<BrandSchemaType>("Brand", BrandSchema);
