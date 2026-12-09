import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

/**
 * Immutable audit trail of important administrative actions
 * (product deleted, order status changed, permission changed, ...).
 *
 * Recording is fire-and-forget: a logging failure must never break the
 * business operation that triggered it.
 */
const ActivityLogSchema = new Schema(
  {
    actor: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    actorRole: {
      type: String,
      required: true,
    },
    /** Verb, e.g. `created`, `updated`, `deleted`, `status_changed`. */
    action: {
      type: String,
      required: true,
      trim: true,
    },
    /** Module the action belongs to, e.g. `products`, `moderators`. */
    module: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    /** Id of the affected record, stored as a string to stay polymorphic. */
    targetId: {
      type: String,
      trim: true,
    },
    targetModel: {
      type: String,
      trim: true,
    },
    /** Human-readable summary for the activity log UI. */
    description: {
      type: String,
      trim: true,
    },
    metadata: {
      type: Schema.Types.Mixed,
    },
    ip: {
      type: String,
      trim: true,
    },
    userAgent: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

ActivityLogSchema.index({ createdAt: -1 });
ActivityLogSchema.index({ actor: 1, createdAt: -1 });

export type ActivityLogDoc = InferSchemaType<typeof ActivityLogSchema>;

export const ActivityLog: Model<ActivityLogDoc> =
  models.ActivityLog ?? model<ActivityLogDoc>("ActivityLog", ActivityLogSchema);
