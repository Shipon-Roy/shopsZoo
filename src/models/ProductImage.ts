import { Schema, model, models, type Model, type Types } from "mongoose";

import { IMAGE_UPLOAD } from "@/config/constants";

/**
 * Product image binary, stored in MongoDB (Cloudinary is excluded by design).
 *
 * Images live in their own collection instead of on the product document so
 * listing queries never pull megabytes of Buffers: `data` is `select: false`
 * and only the image route asks for it. The smallest `sortOrder` is the
 * primary image shown on cards.
 */
export interface ProductImageSchemaType {
  _id: Types.ObjectId;
  product: Types.ObjectId;
  alt: string;
  sortOrder: number;
  contentType: string;
  width: number;
  height: number;
  data: Buffer;
  sizeBytes: number;
  createdAt: Date;
}

const ProductImageSchema = new Schema<ProductImageSchemaType>(
  {
    product: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    alt: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
    contentType: {
      type: String,
      required: true,
      enum: [...IMAGE_UPLOAD.ALLOWED_MIME_TYPES],
    },
    width: {
      type: Number,
      required: true,
      min: 1,
      max: 10_000,
    },
    height: {
      type: Number,
      required: true,
      min: 1,
      max: 10_000,
    },
    data: {
      type: Buffer,
      required: true,
      select: false,
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 1,
      max: IMAGE_UPLOAD.MAX_SIZE_BYTES,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

ProductImageSchema.index({ product: 1, sortOrder: 1 });

export type ProductImageDoc = ProductImageSchemaType;

export const ProductImage: Model<ProductImageSchemaType> =
  models.ProductImage ?? model<ProductImageSchemaType>("ProductImage", ProductImageSchema);
