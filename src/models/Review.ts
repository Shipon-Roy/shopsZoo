import { Schema, model, models, type Model, type Types } from "mongoose";

import { REVIEW_STATUSES } from "@/config/constants";

/**
 * A customer's review of a product they have actually received.
 *
 * Eligibility is enforced by the review service (a `delivered` order
 * must contain the product), and `order` is stored so that claim stays
 * verifiable later. One review per customer per product — the unique
 * `{ user, product }` index below is the duplicate guard.
 *
 * `status` starts `pending` and only `approved` rows count towards the
 * denormalised `Product.rating` rollup (recomputed on every moderation
 * change, see `recomputeProductRating`).
 */
export interface ReviewSchemaType {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  product: Types.ObjectId;
  /** The delivered order that qualified the reviewer (audit trail). */
  order: Types.ObjectId;
  rating: number;
  title?: string;
  body: string;
  status: (typeof REVIEW_STATUSES)[number];
  createdAt: Date;
  updatedAt: Date;
}

const ReviewSchema = new Schema<ReviewSchemaType>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    product: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    order: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },
    title: {
      type: String,
      trim: true,
      maxlength: 100,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    status: {
      type: String,
      required: true,
      enum: REVIEW_STATUSES,
      default: "pending",
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// A customer can review a product at most once.
ReviewSchema.index({ user: 1, product: 1 }, { unique: true });
// Public list: approved reviews of a product, newest first.
ReviewSchema.index({ product: 1, status: 1, createdAt: -1 });
// Admin moderation queue.
ReviewSchema.index({ status: 1, createdAt: -1 });

export type ReviewDoc = ReviewSchemaType;

export const Review: Model<ReviewSchemaType> =
  models.Review ?? model<ReviewSchemaType>("Review", ReviewSchema);
