import { z } from "zod";

/** Password policy shared by registration and account creation. */
export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be at most 72 characters") // bcrypt truncates beyond 72 bytes
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/[0-9]/, "Password must contain a number");

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Email is too long")
  .pipe(z.email("Enter a valid email address"));

/** BD-style phone numbers: optional, digits with +, -, spaces and parens. */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^[0-9+\-()\s]{7,20}$/, "Enter a valid phone number")
  .optional();

/**
 * Phone input for registration / moderator creation: a blank field means
 * "no phone" (normalised to `undefined`) because the UI labels it optional.
 */
export const optionalPhoneInputSchema = z
  .union([z.literal(""), phoneSchema])
  .transform((value) => (value === "" ? undefined : value))
  .optional();

/**
 * Phone input for partial updates: valid number (change), `""` (clear) or
 * `undefined` (leave untouched).
 */
export const clearablePhoneSchema = z.union([phoneSchema, z.literal("")]);

export const nameSchema = z
  .string()
  .trim()
  .min(2, "Name must be at least 2 characters")
  .max(100, "Name must be at most 100 characters");

export const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  phone: optionalPhoneInputSchema,
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(72),
});

export type LoginInput = z.infer<typeof loginSchema>;
