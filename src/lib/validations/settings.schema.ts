import { z } from "zod";

const emailField = z.union([
  z.literal(""),
  z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email("Enter a valid email address")),
]);

const phoneField = z.union([
  z.literal(""),
  z
    .string()
    .trim()
    .regex(/^[0-9+\-()\s]{7,20}$/, "Enter a valid phone number"),
]);

/**
 * Store settings update (Settings module).
 *
 * Every field is optional so a PATCH can save one field at a time, but at
 * least one must be present. Blank strings explicitly clear optional text
 * (`tagline`, `supportEmail`, `supportPhone`, `address`, `announcement`);
 * `storeName` is required to stay a real name.
 */
export const updateSettingsSchema = z
  .object({
    storeName: z
      .string()
      .trim()
      .min(2, "Store name must be at least 2 characters")
      .max(60, "Store name is too long"),
    tagline: z.string().trim().max(160, "Tagline is too long"),
    supportEmail: emailField,
    supportPhone: phoneField,
    address: z.string().trim().max(200, "Address is too long"),
    announcement: z.string().trim().max(200, "Announcement is too long"),
  })
  .partial()
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one field to update",
  );

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
