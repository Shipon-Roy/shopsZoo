import { Types } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { STORE_SETTINGS_DEFAULTS } from "@/config/constants";
import { connectDB } from "@/lib/db";
import type { ShippingRule } from "@/lib/orders/pricing";
import {
  StoreSetting,
  type StoreSettingSchemaType,
} from "@/models/StoreSetting";
import type { UpdateSettingsInput } from "@/lib/validations/settings.schema";

import { recordActivity } from "./activity-log.service";

export interface StoreSettingsDTO {
  storeName: string;
  tagline: string;
  supportEmail: string;
  supportPhone: string;
  address: string;
  announcement: string;
  /** Flat delivery fee in store currency (0 = free delivery). */
  shippingFee: number;
  /** Subtotal at or above which delivery is free (0 = always free). */
  freeShippingThreshold: number;
  /** Prefix for new order numbers, e.g. `SZ` → `SZ-000001`. */
  orderPrefix: string;
  /** When true, `placeOrder` rejects new checkouts and the cart/checkout show a notice. */
  ordersPaused: boolean;
  /** Optional custom message shown while ordering is paused ("" = default copy). */
  ordersPausedMessage: string;
  facebookUrl: string;
  instagramUrl: string;
  twitterUrl: string;
  youtubeUrl: string;
  updatedAt?: Date;
}

/** Editable scalar fields copied from the update input onto the document. */
const EDITABLE_FIELDS = [
  "storeName",
  "tagline",
  "supportEmail",
  "supportPhone",
  "address",
  "announcement",
  "shippingFee",
  "freeShippingThreshold",
  "orderPrefix",
  "ordersPaused",
  "ordersPausedMessage",
  "facebookUrl",
  "instagramUrl",
  "twitterUrl",
  "youtubeUrl",
] as const;

function toDTO(doc: StoreSettingSchemaType): StoreSettingsDTO {
  return {
    storeName: doc.storeName,
    tagline: doc.tagline ?? "",
    supportEmail: doc.supportEmail ?? "",
    supportPhone: doc.supportPhone ?? "",
    address: doc.address ?? "",
    announcement: doc.announcement ?? "",
    // `??` (not `||`) keeps an explicit 0 = free delivery.
    shippingFee: doc.shippingFee ?? STORE_SETTINGS_DEFAULTS.shippingFee,
    freeShippingThreshold:
      doc.freeShippingThreshold ?? STORE_SETTINGS_DEFAULTS.freeShippingThreshold,
    orderPrefix: doc.orderPrefix ?? STORE_SETTINGS_DEFAULTS.orderPrefix,
    ordersPaused: doc.ordersPaused ?? false,
    ordersPausedMessage: doc.ordersPausedMessage ?? "",
    facebookUrl: doc.facebookUrl ?? "",
    instagramUrl: doc.instagramUrl ?? "",
    twitterUrl: doc.twitterUrl ?? "",
    youtubeUrl: doc.youtubeUrl ?? "",
    updatedAt: doc.updatedAt,
  };
}

/** Shipping rule the pricing helpers expect, derived from the settings row. */
export function toShippingRule(
  settings: Pick<StoreSettingsDTO, "shippingFee" | "freeShippingThreshold">,
): ShippingRule {
  return {
    fee: settings.shippingFee,
    freeOver: settings.freeShippingThreshold,
  };
}

/** Current store settings, falling back to the code defaults when unsaved. */
export async function getStoreSettings(): Promise<StoreSettingsDTO> {
  await connectDB();

  const doc = await StoreSetting.findOne({ key: "store" }).lean();
  return doc ? toDTO(doc) : { ...STORE_SETTINGS_DEFAULTS };
}

/**
 * Partial update of the singleton store settings row, with an audit entry.
 *
 * The first save materialises the defaults merged with the submitted fields
 * so the document is always complete; clearing an optional field is done by
 * sending `""` (kept as an empty string, which the storefront treats as unset).
 */
export async function updateStoreSettings(
  input: UpdateSettingsInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<StoreSettingsDTO> {
  await connectDB();

  const changes: Partial<
    Pick<StoreSettingSchemaType, (typeof EDITABLE_FIELDS)[number]>
  > = {};

  for (const key of EDITABLE_FIELDS) {
    const value = input[key];
    if (value !== undefined) {
      // Each key's input type matches its schema field; the indexed
      // assignment needs the cast because the union spans string|number.
      (changes as Record<string, unknown>)[key] = value;
    }
  }

  const fields = Object.keys(changes);

  let doc = await StoreSetting.findOne({ key: "store" });
  if (!doc) {
    doc = new StoreSetting({ key: "store", ...STORE_SETTINGS_DEFAULTS });
  }

  for (const [key, value] of Object.entries(changes)) {
    if (value !== undefined) {
      doc.set(key, value);
    }
  }
  if (Types.ObjectId.isValid(actor.id)) {
    doc.updatedBy = new Types.ObjectId(actor.id);
  }

  await doc.save();

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "updated",
    module: "settings",
    targetId: doc._id.toString(),
    targetModel: "StoreSetting",
    description: "Updated store settings",
    metadata: { fields },
    ...requestMeta,
  });

  return toDTO(doc);
}
