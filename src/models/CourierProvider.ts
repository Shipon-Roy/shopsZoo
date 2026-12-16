import { Schema, model, models, type Model, type Types } from "mongoose";

/**
 * Courier provider registration (Phase 16 — §7).
 *
 * Operational configuration only — **never secrets**: the API key,
 * API secret and webhook signing secret live in `.env.local`
 * (`COURIER_*`) and are read by the adapter at booking time. This
 * collection answers "is this provider enabled for booking right
 * now?" and carries the human-facing label/description the dashboard
 * shows, so turning a provider off is a data change, not a deploy.
 *
 * One document per registry key (`manual`, `http`, …). The code
 * registry (`src/lib/couriers`) stays the source of truth for *which*
 * adapters exist; a missing document simply means the provider runs
 * with its defaults (enabled).
 */
export interface CourierProviderSchemaType {
  _id: Types.ObjectId;
  /** Registry key — matches `SHIPMENT_COURIERS` and the adapter id. */
  key: string;
  label: string;
  enabled: boolean;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

const CourierProviderSchema = new Schema<CourierProviderSchemaType>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 60,
    },
    label: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    enabled: {
      type: Boolean,
      default: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export type CourierProviderDoc = CourierProviderSchemaType;

export const CourierProvider: Model<CourierProviderSchemaType> =
  models.CourierProvider ??
  model<CourierProviderSchemaType>("CourierProvider", CourierProviderSchema);
