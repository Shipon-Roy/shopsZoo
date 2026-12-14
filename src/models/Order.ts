import { Schema, model, models, type Model, type Types } from "mongoose";

import { ORDER_STATUSES, PAYMENT_METHODS } from "@/config/constants";

/**
 * A placed order (Phase 5 — cash on delivery).
 *
 * Line items are *snapshots*: name, slug, SKU and price are copied from
 * the product at placement time so a later price edit or a product
 * deletion can never rewrite history. `product` stays as a reference for
 * linkage (image URL, stock bookkeeping) but nothing on this document
 * re-reads live pricing.
 *
 * All money fields (`subtotal`, `shippingFee`, `total`) are computed
 * server-side by `computeTotals()` — the request body never carries them.
 */
export interface OrderItemSnapshot {
  product: Types.ObjectId;
  name: string;
  slug: string;
  sku?: string;
  /** Unit price paid, in store currency. */
  price: number;
  /** Original price at placement (for strikethrough), when it existed. */
  compareAtPrice?: number;
  qty: number;
  /** First gallery image at placement — powers `/api/images/...`. */
  imageId?: Types.ObjectId;
  /**
   * Variant chosen at placement (Phase 13): the id so a support agent
   * can find the option, the label so a human never has to. Both absent
   * on plain (single-SKU) lines and on orders placed before Phase 13.
   */
  variantId?: Types.ObjectId;
  variantLabel?: string;
}

export interface ShippingAddress {
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  /** Present on every order placed since Phase 12; optional for legacy docs. */
  district?: string;
  /** Thana / area within the district, when the customer knew it. */
  area?: string;
  postalCode?: string;
  country: string;
}

/**
 * Snapshot of the coupon redeemed on this order (Phase 11).
 *
 * Copied at placement so a later coupon edit or deletion never rewrites
 * the bill — the order shows exactly what was honoured.
 */
export interface OrderCouponSnapshot {
  code: string;
  discountType: "fixed" | "percentage";
  discountValue: number;
  /** The amount actually taken off this order. */
  discountAmount: number;
}

export interface OrderStatusEntry {
  _id: Types.ObjectId;
  status: string;
  at: Date;
  /** User id who applied the transition (the customer for `pending`). */
  by?: Types.ObjectId;
  byName?: string;
  note?: string;
}

export interface OrderSchemaType {
  _id: Types.ObjectId;
  orderNumber: string;
  user: Types.ObjectId;
  items: OrderItemSnapshot[];
  subtotal: number;
  /** Pre-computed coupon discount (0 when no coupon was redeemed). */
  discount: number;
  coupon?: OrderCouponSnapshot;
  shippingFee: number;
  total: number;
  paymentMethod: string;
  status: string;
  shippingAddress: ShippingAddress;
  note?: string;
  statusHistory: OrderStatusEntry[];
  placedAt: Date;
  /**
   * Client-supplied idempotency key (Phase 14, §18). A retry of the
   * same checkout (network blip, double-click) carries the same key and
   * resolves to *this* order instead of charging stock twice. Absent on
   * orders placed before Phase 14 and on orders whose client never sent
   * one — the unique index below is partial, so `null` is not indexed.
   */
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const OrderItemSchema = new Schema<OrderItemSnapshot>(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, required: true, maxlength: 200 },
    slug: { type: String, required: true, maxlength: 220 },
    sku: { type: String, maxlength: 64 },
    price: { type: Number, required: true, min: 0 },
    compareAtPrice: { type: Number, min: 0 },
    qty: { type: Number, required: true, min: 1 },
    imageId: { type: Schema.Types.ObjectId },
    variantId: { type: Schema.Types.ObjectId },
    variantLabel: { type: String, maxlength: 120 },
  },
  { _id: false },
);

const ShippingAddressSchema = new Schema<ShippingAddress>(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, trim: true, maxlength: 20 },
    addressLine1: { type: String, required: true, trim: true, maxlength: 200 },
    addressLine2: { type: String, trim: true, maxlength: 200 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    // Optional *in the document* (orders placed before Phase 12 have no
    // district) but required by `shippingAddressSchema` on every new
    // placement — the Zod layer is the enforcement point.
    district: { type: String, trim: true, maxlength: 80 },
    area: { type: String, trim: true, maxlength: 80 },
    postalCode: { type: String, trim: true, maxlength: 12 },
    country: { type: String, required: true, trim: true, maxlength: 60 },
  },
  { _id: false },
);

const StatusEntrySchema = new Schema<OrderStatusEntry>(
  {
    status: { type: String, required: true, enum: ORDER_STATUSES },
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: "User" },
    byName: { type: String, maxlength: 80 },
    note: { type: String, trim: true, maxlength: 500 },
  },
  { _id: true },
);

const OrderCouponSchema = new Schema<OrderCouponSnapshot>(
  {
    code: { type: String, required: true, maxlength: 40, uppercase: true },
    discountType: { type: String, required: true, enum: ["fixed", "percentage"] },
    discountValue: { type: Number, required: true, min: 0.01 },
    discountAmount: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const OrderSchema = new Schema<OrderSchemaType>(
  {
    orderNumber: {
      type: String,
      required: true,
      unique: true,
      maxlength: 20,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    items: {
      type: [OrderItemSchema],
      required: true,
      validate: {
        validator: (items: OrderItemSnapshot[]) => items.length > 0,
        message: "An order must contain at least one item",
      },
    },
    subtotal: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    coupon: { type: OrderCouponSchema },
    shippingFee: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
    paymentMethod: {
      type: String,
      enum: PAYMENT_METHODS,
      default: "cod",
    },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: "pending",
    },
    shippingAddress: {
      type: ShippingAddressSchema,
      required: true,
    },
    note: { type: String, trim: true, maxlength: 500 },
    idempotencyKey: { type: String, trim: true, minlength: 8, maxlength: 64 },
    statusHistory: {
      type: [StatusEntrySchema],
      default: [],
    },
    placedAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

OrderSchema.index({ user: 1, placedAt: -1 });
OrderSchema.index({ status: 1, placedAt: -1 });
OrderSchema.index({ placedAt: -1 });
// Order-number search (admin list `?q=`) is covered by the path-level
// `unique: true` index on `orderNumber` — do not declare it twice.
//
// Idempotency (Phase 14): one order per (user, key) — scoped per account
// so a foreign key can never collide with another customer's order; the
// partial filter keeps legacy/keyless rows out of the index.
OrderSchema.index(
  { user: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } },
);

export type OrderDoc = OrderSchemaType;

export const Order: Model<OrderSchemaType> =
  models.Order ?? model<OrderSchemaType>("Order", OrderSchema);
