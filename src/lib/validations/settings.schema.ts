import { z } from "zod";

import { isHttpUrl } from "@/lib/utils/url";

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

const socialUrlField = z
  .string()
  .trim()
  .max(300, "URL is too long")
  .refine((value) => value === "" || isHttpUrl(value), "Enter a valid http(s) URL");

const shippingFeeField = z
  .number({ error: "Delivery fee is required" })
  .min(0, "Delivery fee cannot be negative")
  .max(100000, "Delivery fee is too high");

const freeShippingThresholdField = z
  .number({ error: "Free-shipping threshold is required" })
  .min(0, "Threshold cannot be negative")
  .max(1000000, "Threshold is too high");

const orderPrefixField = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{2,6}$/, "Order prefix must be 2–6 letters or numbers")
  .transform((value) => value.toUpperCase());

/**
 * Store settings update (Settings module).
 *
 * Every field is optional so a PATCH can save one field at a time, but at
 * least one must be present. Blank strings explicitly clear optional text
 * (`tagline`, `supportEmail`, `supportPhone`, `address`, `announcement`,
 * `ordersPausedMessage` and the social links); `storeName` and
 * `orderPrefix` stay required shapes, and shipping numbers may be 0
 * (free delivery / free on every order).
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
    shippingFee: shippingFeeField,
    freeShippingThreshold: freeShippingThresholdField,
    orderPrefix: orderPrefixField,
    ordersPaused: z.boolean(),
    ordersPausedMessage: z
      .string()
      .trim()
      .max(200, "Pause message is too long"),
    facebookUrl: socialUrlField,
    instagramUrl: socialUrlField,
    twitterUrl: socialUrlField,
    youtubeUrl: socialUrlField,
  })
  .partial()
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one field to update",
  );

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
