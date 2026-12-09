import { Schema, model, models, type Model, type Types } from "mongoose";

import { USER_ROLES, type UserRole } from "@/lib/auth/types";

/**
 * Role catalog: `super_admin`, `moderator`, `customer`.
 *
 * Roles themselves carry no permission list — moderator permissions are
 * assigned per user so each moderator gets exactly what the Super Admin
 * grants (spec: "A Moderator must not automatically receive all permissions").
 */
export interface RoleSchemaType {
  _id: Types.ObjectId;
  key: UserRole;
  name: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

const RoleSchema = new Schema<RoleSchemaType>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      enum: Object.values(USER_ROLES),
    },
    name: {
      type: String,
      required: true,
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

export type RoleDoc = RoleSchemaType;

export const Role: Model<RoleSchemaType> = models.Role ?? model<RoleSchemaType>("Role", RoleSchema);
