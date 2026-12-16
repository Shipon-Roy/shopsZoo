import { Schema, model, models, type Model, type Types } from "mongoose";

import {
  SETTLEMENT_STATUSES,
  type SettlementStatus,
} from "@/config/constants";

/**
 * Cash-on-delivery settlement record (Phase 16 — §7).
 *
 * One document per COD order, created the moment its shipment is
 * booked — the cash the courier will collect is now a tracked
 * obligation, not an inference from the order status:
 *
 *   open ──▶ collected ──▶ remitted        (terminal)
 *      └────▶ void                          (terminal)
 *
 *  - `open`      — the shipment is out (or awaiting delivery); the
 *                  courier has not collected the cash yet;
 *  - `collected` — the shipment reached `delivered`: the courier
 *                  holds the cash and owes it to us;
 *  - `remitted`  — staff confirmed the courier paid out
 *                  (`remittedReference` records the proof);
 *  - `void`      — the order was cancelled or returned, so there is
 *                  nothing to settle (`voidReason` says why).
 *
 * The lifecycle is driven by real events only: booking opens it, the
 * delivery transition (staff path *or* signed provider webhook)
 * collects it, an explicit staff action remits it, and a cancel/return
 * voids it. Nothing is ever marked remitted automatically — there is
 * no payment-provider callback that could prove it.
 *
 * The vocabulary lives in `SETTLEMENT_STATUSES`
 * (`src/config/constants.ts`) so the admin list schema, the state
 * machine and this model can never drift apart; the exported alias
 * below keeps the domain name available to both.
 */
export type CodSettlementStatus = SettlementStatus;

export interface CodSettlementStatusEntry {
  status: CodSettlementStatus;
  at: Date;
  by?: Types.ObjectId;
  byName?: string;
  note?: string;
}

export interface CodSettlementSchemaType {
  _id: Types.ObjectId;
  order: Types.ObjectId;
  shipment?: Types.ObjectId;
  orderNumber: string;
  /** Cash the courier collects on delivery (the order total). */
  amount: number;
  status: CodSettlementStatus;
  collectedAt?: Date;
  remittedAt?: Date;
  /** Proof of payout (bank transfer id, cash-memo number, …). */
  remittedReference?: string;
  remittedBy?: Types.ObjectId;
  voidReason?: string;
  history: CodSettlementStatusEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const SettlementEntrySchema = new Schema<CodSettlementStatusEntry>(
  {
    status: { type: String, required: true, enum: SETTLEMENT_STATUSES },
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: "User" },
    byName: { type: String, maxlength: 80 },
    note: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false },
);

const CodSettlementSchema = new Schema<CodSettlementSchemaType>(
  {
    order: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      unique: true, // one settlement per order (creates the index)
    },
    shipment: {
      type: Schema.Types.ObjectId,
      ref: "Shipment",
    },
    orderNumber: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      required: true,
      enum: SETTLEMENT_STATUSES,
      default: "open",
    },
    collectedAt: {
      type: Date,
    },
    remittedAt: {
      type: Date,
    },
    remittedReference: {
      type: String,
      trim: true,
      maxlength: 200,
    },
    remittedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    voidReason: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    history: {
      type: [SettlementEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

CodSettlementSchema.index({ status: 1, updatedAt: -1 });

export type CodSettlementDoc = CodSettlementSchemaType;

export const CodSettlement: Model<CodSettlementSchemaType> =
  models.CodSettlement ??
  model<CodSettlementSchemaType>("CodSettlement", CodSettlementSchema);
