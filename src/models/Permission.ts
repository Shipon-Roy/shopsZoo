import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

/**
 * Catalog of every assignable permission, e.g. `products:view`.
 *
 * Rows are created from PERMISSION_CATALOG (see src/lib/permissions) by the
 * seed script / `ensurePermissionCatalog()`. Moderators are granted subsets of
 * these via `User.permissions`; the Super Admin bypasses checks by role.
 */
const PermissionSchema = new Schema(
  {
    module: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    action: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    /** Stable composite key `module:action`, unique-indexed. */
    key: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

PermissionSchema.index({ module: 1, action: 1 });

export type PermissionDoc = InferSchemaType<typeof PermissionSchema>;

export const Permission: Model<PermissionDoc> =
  models.Permission ?? model<PermissionDoc>("Permission", PermissionSchema);
