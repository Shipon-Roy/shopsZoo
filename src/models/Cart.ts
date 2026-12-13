import { Schema, model, models, type Model, type Types } from "mongoose";

import { CART_LIMITS } from "@/config/constants";

/**
 * A shopping cart — one document per owner, either a signed-in user or
 * an anonymous visitor identified by an httpOnly guest cookie.
 *
 * The cart stores references and quantities only. Prices, names and
 * availability are hydrated from the Product collection on every read,
 * so a price change or a product going offline is reflected instantly
 * and a stale cart can never quote an old price.
 */
export interface CartItemLine {
  _id: Types.ObjectId;
  product: Types.ObjectId;
  /**
   * Chosen variant (Phase 13), or `null`/absent for a plain line. Line
   * identity is `(product, variant)`: the same product in two variants
   * is two lines, because they have different prices and stock pools.
   */
  variant?: Types.ObjectId | null;
  qty: number;
  addedAt: Date;
}

export interface CartSchemaType {
  _id: Types.ObjectId;
  ownerKind: "user" | "guest";
  /** `users._id` string for user carts, guest UUID for anonymous carts. */
  ownerKey: string;
  items: CartItemLine[];
  createdAt: Date;
  updatedAt: Date;
}

const CartItemSchema = new Schema<CartItemLine>(
  {
    product: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    // `null` (not "missing") so line identity is comparable in queries;
    // pre-Phase-13 lines read as null too, because `{variant: null}`
    // matches both an absent and a null field.
    variant: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    qty: {
      type: Number,
      required: true,
      min: CART_LIMITS.MIN_QTY,
      max: CART_LIMITS.MAX_QTY,
    },
    addedAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  { _id: true },
);

const CartSchema = new Schema<CartSchemaType>(
  {
    ownerKind: {
      type: String,
      enum: ["user", "guest"],
      required: true,
    },
    ownerKey: {
      type: String,
      required: true,
      maxlength: 120,
    },
    items: {
      type: [CartItemSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// One cart per owner, ever.
CartSchema.index({ ownerKind: 1, ownerKey: 1 }, { unique: true });
CartSchema.index({ updatedAt: 1 });

export type CartDoc = CartSchemaType;

export const Cart: Model<CartSchemaType> =
  models.Cart ?? model<CartSchemaType>("Cart", CartSchema);
