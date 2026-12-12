import { Schema, model, models, type Model, type Types } from "mongoose";

/**
 * Discount coupon (Phase 11).
 *
 * The document stores the *rules*; usage is tracked two ways:
 *
 * - `usedCount` — total redemptions, incremented atomically with a
 *   conditional `$inc` at order placement (a guard on `usageLimit`
 *   makes the last redemption race-safe);
 * - per-customer usage is derived from the orders themselves
 *   (`Order.coupon.code`), so history can never drift from the ledger.
 *
 * Money rules live in `src/lib/orders/pricing.ts` — this model never
 * computes a discount itself.
 */
export interface CouponSchemaType {
  _id: Types.ObjectId;
  /** Uppercase code the customer types, e.g. `SAVE10`. Unique. */
  code: string;
  description?: string;
  discountType: "fixed" | "percentage";
  /** Fixed amount in store currency, or percentage (1–100). */
  discountValue: number;
  /** Minimum pre-discount subtotal required to redeem. */
  minOrderAmount: number;
  /** Cap for percentage coupons (ignored for fixed). */
  maxDiscount?: number;
  /** Total redemptions allowed; `undefined` = unlimited. */
  usageLimit?: number;
  usedCount: number;
  /** Redemptions allowed per customer (derived check against orders). */
  perCustomerLimit: number;
  startsAt?: Date;
  expiresAt?: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const CouponSchema = new Schema<CouponSchemaType>(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      maxlength: 40,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 200,
    },
    discountType: {
      type: String,
      required: true,
      enum: ["fixed", "percentage"],
    },
    discountValue: {
      type: Number,
      required: true,
      min: 0.01,
    },
    minOrderAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxDiscount: {
      type: Number,
      min: 0,
    },
    usageLimit: {
      type: Number,
      min: 1,
    },
    usedCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    perCustomerLimit: {
      type: Number,
      default: 1,
      min: 1,
    },
    startsAt: {
      type: Date,
    },
    expiresAt: {
      type: Date,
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

CouponSchema.index({ isActive: 1, expiresAt: 1 });

export type CouponDoc = CouponSchemaType;

export const Coupon: Model<CouponSchemaType> =
  models.Coupon ?? model<CouponSchemaType>("Coupon", CouponSchema);
