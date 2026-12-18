import { z } from "zod";

import { PAGINATION } from "@/config/constants";
import { getAllPermissionKeys } from "@/lib/permissions";
import {
  clearablePhoneSchema,
  emailSchema,
  nameSchema,
  optionalPhoneInputSchema,
  passwordSchema,
} from "./auth.schema";

/** Keys must exist in the assignable catalog — nothing else can be granted. */
export const permissionKeysSchema = z
  .array(
    z
      .string()
      .trim()
      .toLowerCase()
      .refine(
        (key) => getAllPermissionKeys().includes(key),
        "Unknown permission key",
      ),
  )
  .max(200, "Too many permissions")
  .default([]);

export const createModeratorSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  phone: optionalPhoneInputSchema,
  permissions: permissionKeysSchema,
});

export type CreateModeratorInput = z.infer<typeof createModeratorSchema>;

export const updateModeratorSchema = z
  .object({
    name: nameSchema.optional(),
    phone: clearablePhoneSchema,
    password: passwordSchema.optional(),
    isBlocked: z.boolean().optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one field to update",
  );

export type UpdateModeratorInput = z.infer<typeof updateModeratorSchema>;

export const setPermissionsSchema = z.object({
  permissions: permissionKeysSchema,
});

export type SetPermissionsInput = z.infer<typeof setPermissionsSchema>;

export const listModeratorsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
  q: z.string().trim().min(1).max(200).optional(),
  isBlocked: z
    .enum(["all", "active", "blocked"])
    .default("all"),
});

export type ListModeratorsQuery = z.infer<typeof listModeratorsQuerySchema>;
