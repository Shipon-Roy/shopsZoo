import { Schema, model, models, type Model, type Types } from "mongoose";

import { SHIPMENT_COURIERS, SHIPMENT_STATUSES } from "@/config/constants";

/**
 * A courier shipment booked for an order (Phase 7).
 *
 * One shipment per order (`order` is unique): re-booking answers 409,
 * exactly like a duplicate review. The document stores a status
 * history rather than a mutable status alone, so every courier move
 * is auditable the same way order transitions are.
 *
 * The shipment deliberately does NOT snapshot the address — it always
 * renders from its order, so there is one source of truth for where a
 * package goes.
 */

export interface ShipmentStatusEntry {
  _id: Types.ObjectId;
  status: string;
  at: Date;
  /** User id who applied the transition. */
  by?: Types.ObjectId;
  byName?: string;
  note?: string;
}

export interface ShipmentSchemaType {
  _id: Types.ObjectId;
  order: Types.ObjectId;
  courier: string;
  trackingNumber: string;
  status: string;
  statusHistory: ShipmentStatusEntry[];
  bookedAt: Date;
  /** Set once, when the shipment reaches `delivered`. */
  deliveredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const StatusEntrySchema = new Schema<ShipmentStatusEntry>(
  {
    status: { type: String, required: true, enum: SHIPMENT_STATUSES },
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: "User" },
    byName: { type: String, maxlength: 80 },
    note: { type: String, trim: true, maxlength: 500 },
  },
  { _id: true },
);

const ShipmentSchema = new Schema<ShipmentSchemaType>(
  {
    order: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      unique: true, // one shipment per order (creates the index)
    },
    courier: {
      type: String,
      required: true,
      enum: SHIPMENT_COURIERS,
    },
    trackingNumber: {
      type: String,
      required: true,
      unique: true, // provider-unique (creates the index)
      maxlength: 64,
    },
    status: {
      type: String,
      required: true,
      enum: SHIPMENT_STATUSES,
      default: "booked",
    },
    statusHistory: {
      type: [StatusEntrySchema],
      default: [],
    },
    bookedAt: {
      type: Date,
      default: () => new Date(),
    },
    deliveredAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

ShipmentSchema.index({ status: 1, bookedAt: -1 });
// `order` and `trackingNumber` are covered by their path-level
// `unique: true` indexes — do not declare them twice.

export type ShipmentDoc = ShipmentSchemaType;

export const Shipment: Model<ShipmentSchemaType> =
  models.Shipment ?? model<ShipmentSchemaType>("Shipment", ShipmentSchema);
