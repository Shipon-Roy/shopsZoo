import { Types } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { STORE_SETTINGS_DEFAULTS } from "@/config/constants";
import { connectDB } from "@/lib/db";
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
  updatedAt?: Date;
}

function toDTO(doc: StoreSettingSchemaType): StoreSettingsDTO {
  return {
    storeName: doc.storeName,
    tagline: doc.tagline ?? "",
    supportEmail: doc.supportEmail ?? "",
    supportPhone: doc.supportPhone ?? "",
    address: doc.address ?? "",
    announcement: doc.announcement ?? "",
    updatedAt: doc.updatedAt,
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
    Pick<
      StoreSettingSchemaType,
      | "storeName"
      | "tagline"
      | "supportEmail"
      | "supportPhone"
      | "address"
      | "announcement"
    >
  > = {};

  for (const key of [
    "storeName",
    "tagline",
    "supportEmail",
    "supportPhone",
    "address",
    "announcement",
  ] as const) {
    const value = input[key];
    if (value !== undefined) changes[key] = value;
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
