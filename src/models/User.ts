import { Schema, model, models, type Model, type Types } from "mongoose";

/**
 * Application user — customers, moderators and the Super Admin all live in
 * this one collection, differentiated by `role`.
 *
 * Security notes:
 * - `password` is bcrypt-hashed and `select: false` so it is never returned
 *   by a query unless explicitly requested (`.select("+password")`).
 * - `permissions` is only populated for moderators; the Super Admin bypasses
 *   permission checks by role.
 */
export interface UserSchemaType {
  _id: Types.ObjectId;
  name: string;
  email: string;
  password: string;
  phone?: string;
  role: Types.ObjectId;
  permissions: string[];
  isBlocked: boolean;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<UserSchemaType>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    phone: {
      type: String,
      trim: true,
      maxlength: 20,
    },
    role: {
      type: Schema.Types.ObjectId,
      ref: "Role",
      required: true,
    },
    /**
     * Granted permission keys (`module:action`) — moderators only.
     *
     * Keys are validated against the `permissions` catalog on every write,
     * so a string here can never reference something unassignable.
     */
    permissions: {
      type: [String],
      default: [],
      trim: true,
      lowercase: true,
    },
    isBlocked: {
      type: Boolean,
      default: false,
    },
    lastLoginAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

UserSchema.index({ role: 1 });
UserSchema.index({ createdAt: -1 });
UserSchema.index({ name: "text", email: "text" });

/** Shape safe to return to clients — never includes the password hash. */
export function toPublicUser(user: UserSchemaType) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone,
    isBlocked: user.isBlocked,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export type UserDoc = UserSchemaType & { _id: Types.ObjectId };

export const User: Model<UserSchemaType> =
  models.User ?? model<UserSchemaType>("User", UserSchema);
