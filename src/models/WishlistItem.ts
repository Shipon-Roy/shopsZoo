import { Schema, model, models, type Model, type Types } from "mongoose";

/**
 * A saved-for-later product in a signed-in customer's wishlist.
 *
 * Wishlist entries require an account (guests get redirected to sign in),
 * which keeps a single, unambiguous owner per row and makes the unique
 * index below the duplicate guard.
 */
export interface WishlistItemSchemaType {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  product: Types.ObjectId;
  createdAt: Date;
}

const WishlistItemSchema = new Schema<WishlistItemSchemaType>(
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
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

// A product can appear in a user's wishlist at most once.
WishlistItemSchema.index({ user: 1, product: 1 }, { unique: true });
WishlistItemSchema.index({ user: 1, createdAt: -1 });

export type WishlistItemDoc = WishlistItemSchemaType;

export const WishlistItem: Model<WishlistItemSchemaType> =
  models.WishlistItem ?? model<WishlistItemSchemaType>("WishlistItem", WishlistItemSchema);
