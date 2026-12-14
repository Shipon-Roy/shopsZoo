import { Schema, model, models, type InferSchemaType, type Model, type Types } from "mongoose";

/**
 * Inventory movements ledger (Phase 14 — §8).
 *
 * Every change to a sellable stock pool appends exactly one row here:
 *
 *  - `sale`       — an order was placed (delta negative);
 *  - `restock`    — a cancellation or a return put units back (positive);
 *  - `adjustment` — staff corrected stock by hand, positive or negative.
 *
 * The row records the pool it touched: `variantId` present means the
 * option's own pool, absent means the single-SKU product pool. For a
 * variant product the product-level rollup is *derived* from its options
 * and is therefore never logged separately — logging both would double
 * count every sale.
 *
 * `stockAfter` is the pool's value immediately after the change, so the
 * ledger can be reconciled against the live document without replaying
 * history, and `variantLabel` is snapshotted because an option can be
 * deleted later (the id would then dangle).
 *
 * The ledger is append-only: no update or delete paths exist in the
 * service layer.
 */
export type InventoryMovementType = "sale" | "restock" | "adjustment";

const INVENTORY_MOVEMENT_TYPES = ["sale", "restock", "adjustment"] as const;

export interface InventoryMovementSchemaType {
  _id: Types.ObjectId;
  product: Types.ObjectId;
  variantId?: Types.ObjectId;
  variantLabel?: string;
  type: InventoryMovementType;
  /** Signed: negative = stock left the pool, positive = stock came back. */
  delta: number;
  /** Value of the touched pool right after the change (never negative). */
  stockAfter: number;
  /** Human-readable cause ("Order SZ…", "Returned by customer", ...). */
  reason?: string;
  order?: Types.ObjectId;
  orderNumber?: string;
  actor?: { id: Types.ObjectId; name: string };
  createdAt: Date;
}

const InventoryMovementSchema = new Schema<InventoryMovementSchemaType>(
  {
    product: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    variantId: { type: Schema.Types.ObjectId },
    variantLabel: { type: String, maxlength: 120 },
    type: { type: String, required: true, enum: INVENTORY_MOVEMENT_TYPES },
    delta: { type: Number, required: true, min: -100_000, max: 100_000 },
    stockAfter: { type: Number, required: true, min: 0 },
    reason: { type: String, trim: true, maxlength: 200 },
    order: { type: Schema.Types.ObjectId, ref: "Order" },
    orderNumber: { type: String, trim: true, maxlength: 20 },
    actor: {
      type: new Schema(
        {
          id: { type: Schema.Types.ObjectId, ref: "User", required: true },
          name: { type: String, required: true, maxlength: 80 },
        },
        { _id: false },
      ),
      required: false,
    },
  },
  {
    // Append-only ledger: createdAt matters, updatedAt does not.
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

InventoryMovementSchema.index({ createdAt: -1 });
InventoryMovementSchema.index({ product: 1, variantId: 1, createdAt: -1 });
InventoryMovementSchema.index({ type: 1, createdAt: -1 });
InventoryMovementSchema.index({ order: 1 });

export type InventoryMovementDoc = InferSchemaType<typeof InventoryMovementSchema>;

export const InventoryMovement =
  (models.InventoryMovement as Model<InventoryMovementSchemaType>) ??
  model<InventoryMovementSchemaType>("InventoryMovement", InventoryMovementSchema);
