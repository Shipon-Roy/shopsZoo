import { Schema, model, models, type Model, type Types } from "mongoose";

import { IMAGE_UPLOAD } from "@/config/constants";

/** Which taxonomy resource owns the row. */
export type TaxonomyImageKind = "category" | "brand";

export const TAXONOMY_IMAGE_KINDS: readonly TaxonomyImageKind[] = ["category", "brand"];

/**
 * Category cover image / brand logo, stored in MongoDB (Cloudinary is
 * excluded by design) — Phase 13.
 *
 * Same rationale as `ProductImage`: the binary lives in its own document
 * with `data: select: false`, so category and brand listings stay cheap
 * and only `GET /api/taxonomy-images/[kind]/[id]` pulls the bytes.
 *
 * One row per owner (unique `{kind, owner}`): uploading a new file
 * replaces the previous one instead of accumulating a gallery, which is
 * what a cover image / logo is.
 */
export interface TaxonomyImageSchemaType {
  _id: Types.ObjectId;
  kind: TaxonomyImageKind;
  /** `categories._id` or `brands._id`. */
  owner: Types.ObjectId;
  alt: string;
  contentType: string;
  width: number;
  height: number;
  data: Buffer;
  sizeBytes: number;
  createdAt: Date;
}

const TaxonomyImageSchema = new Schema<TaxonomyImageSchemaType>(
  {
    kind: {
      type: String,
      enum: [...TAXONOMY_IMAGE_KINDS],
      required: true,
    },
    owner: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    alt: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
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

// At most one cover image / logo per owner.
TaxonomyImageSchema.index({ kind: 1, owner: 1 }, { unique: true });

export type TaxonomyImageDoc = TaxonomyImageSchemaType;

export const TaxonomyImage: Model<TaxonomyImageSchemaType> =
  models.TaxonomyImage ??
  model<TaxonomyImageSchemaType>("TaxonomyImage", TaxonomyImageSchema);
