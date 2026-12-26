import { Schema, model, models, type Model, type Types } from "mongoose";

import { STORE_SETTINGS_DEFAULTS } from "@/config/constants";

/**
 * Store-wide settings (Phase 2 module, wired in the audit pass).
 *
 * A single document keyed by `key: "store"` — this is configuration, not
 * user data, so one row is the whole store. The service falls back to the
 * defaults below whenever the row has not been saved yet, so a fresh
 * installation works before anyone opens /dashboard/settings.
 */
export interface StoreSettingSchemaType {
  _id: Types.ObjectId;
  key: "store";
  storeName: string;
  tagline: string;
  supportEmail: string;
  supportPhone: string;
  address: string;
  announcement: string;
  shippingFee: number;
  freeShippingThreshold: number;
  orderPrefix: string;
  ordersPaused: boolean;
  ordersPausedMessage: string;
  facebookUrl: string;
  instagramUrl: string;
  twitterUrl: string;
  youtubeUrl: string;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const StoreSettingSchema = new Schema<StoreSettingSchemaType>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      enum: ["store"],
      default: "store",
    },
    storeName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 60,
      default: STORE_SETTINGS_DEFAULTS.storeName,
    },
    tagline: {
      type: String,
      trim: true,
      maxlength: 160,
      default: "",
    },
    supportEmail: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
      default: "",
    },
    supportPhone: {
      type: String,
      trim: true,
      maxlength: 20,
      default: "",
    },
    address: {
      type: String,
      trim: true,
      maxlength: 200,
      default: "",
    },
    announcement: {
      type: String,
      trim: true,
      maxlength: 200,
      default: "",
    },
    shippingFee: {
      type: Number,
      min: 0,
      max: 100000,
      default: STORE_SETTINGS_DEFAULTS.shippingFee,
    },
    freeShippingThreshold: {
      type: Number,
      min: 0,
      max: 1000000,
      default: STORE_SETTINGS_DEFAULTS.freeShippingThreshold,
    },
    orderPrefix: {
      type: String,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 6,
      default: STORE_SETTINGS_DEFAULTS.orderPrefix,
    },
    ordersPaused: {
      type: Boolean,
      default: false,
    },
    ordersPausedMessage: {
      type: String,
      trim: true,
      maxlength: 200,
      default: "",
    },
    facebookUrl: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },
    instagramUrl: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },
    twitterUrl: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },
    youtubeUrl: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export type StoreSettingDoc = StoreSettingSchemaType;

export const StoreSetting: Model<StoreSettingSchemaType> =
  models.StoreSetting ??
  model<StoreSettingSchemaType>("StoreSetting", StoreSettingSchema);
