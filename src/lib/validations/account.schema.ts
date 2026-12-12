import { z } from "zod";

// Constants only — this module is imported by client components (the
// account page forms), so it must never pull in Mongoose.
import { passwordSchema } from "./auth.schema";
import { objectIdSchema } from "./common";
import { shippingAddressSchema } from "./order.schema";

/**
 * Customer self-service schemas (Phase 12): profile edit, password
 * change and the delivery address book.
 *
 * The address shape *extends* the checkout `shippingAddressSchema`, so a
 * saved address and an order's shipping block can never drift apart —
 * whatever validates at checkout is exactly what the book stores.
 */

/**
 * Profile patch: `name` and `phone` only. The email is the account's
 * identity and is never writable here (same rule as the admin customer
 * editor); `phone: ""` clears the number (the same convention as
 * `updateCustomer`), `undefined` leaves it alone.
 */
export const updateProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters")
      .max(100, "Name must be at most 100 characters")
      .optional(),
    phone: z
      .string()
      .trim()
      .max(20, "Phone number is too long")
      // Empty means "clear the number"; a value must be a real number.
      .regex(
        /^$|^[0-9+\-()\s]{7,20}$/,
        "Enter a valid phone number, or leave it empty to clear it",
      )
      .optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: "Provide at least one field to update",
  });

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/** Change-password body; the current one is verified server-side. */
export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, "Enter your current password")
      .max(72, "Password must be at most 72 characters"),
    newPassword: passwordSchema,
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    message: "New password must differ from the current one",
    path: ["newPassword"],
  });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** A saved delivery address — checkout fields plus book metadata. */
export const addressSchema = shippingAddressSchema.extend({
  isDefault: z.boolean().default(false),
});

export type AddressInput = z.infer<typeof addressSchema>;

/** Address patch — at least one field must be present. */
export const updateAddressSchema = addressSchema
  .partial()
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: "Provide at least one field to update",
  });

export type UpdateAddressInput = z.infer<typeof updateAddressSchema>;

/** Shared id param for `/api/account/addresses/[id]`. */
export const addressIdParamSchema = z.object({ id: objectIdSchema });
