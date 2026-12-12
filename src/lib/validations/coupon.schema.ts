import { z } from "zod";

// Constants only — this module is imported by client components (the
// checkout coupon box and the dashboard form), so it must never pull
// in Mongoose.
import { PAGINATION } from "@/config/constants";
import { objectIdSchema } from "./common";

/**
 * Coupon schemas (Phase 11).
 *
 * Cross-field rules live here (single write path via the admin API):
 * percentage ≤ 100, `maxDiscount` only for percentage coupons, and the
 * scheduling window must be ordered. The server recomputes every
 * discount amount in `src/lib/orders/pricing.ts` — no client number is
 * ever trusted.
 */

const codeSchema = z
  .string()
  .trim()
  .min(3, "Code must be at least 3 characters")
  .max(40, "Code is too long")
  .regex(
    /^[A-Za-z0-9_-]+$/,
    "Code may contain letters, numbers, dashes and underscores",
  )
  .transform((value) => value.toUpperCase());

const discountValueSchema = z.coerce
  .number()
  .min(0.01, "Discount value must be greater than zero");

export const createCouponSchema = z
  .object({
    code: codeSchema,
    description: z.string().trim().max(200, "Description is too long").optional(),
    discountType: z.enum(["fixed", "percentage"]),
    discountValue: discountValueSchema,
    minOrderAmount: z.coerce.number().min(0, "Minimum order cannot be negative").default(0),
    maxDiscount: z.coerce.number().min(0, "Maximum discount cannot be negative").optional(),
    usageLimit: z.coerce.number().int().min(1, "Usage limit must be at least 1").optional(),
    perCustomerLimit: z.coerce
      .number()
      .int()
      .min(1, "Per-customer limit must be at least 1")
      .default(1),
    startsAt: z.coerce.date().optional(),
    expiresAt: z.coerce.date().optional(),
    isActive: z.boolean().default(true),
  })
  .superRefine((value, ctx) => {
    if (value.discountType === "percentage" && value.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Percentage cannot exceed 100",
      });
    }
    if (value.discountType === "fixed" && value.maxDiscount !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["maxDiscount"],
        message: "Maximum discount only applies to percentage coupons",
      });
    }
    if (value.startsAt && value.expiresAt && value.expiresAt <= value.startsAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["expiresAt"],
        message: "Expiry must be after the start date",
      });
    }
  });

export type CreateCouponInput = z.infer<typeof createCouponSchema>;

export const updateCouponSchema = z
  .object({
    code: codeSchema.optional(),
    description: z.string().trim().max(200, "Description is too long").optional(),
    discountType: z.enum(["fixed", "percentage"]).optional(),
    discountValue: discountValueSchema.optional(),
    minOrderAmount: z.coerce.number().min(0, "Minimum order cannot be negative").optional(),
    maxDiscount: z.coerce.number().min(0, "Maximum discount cannot be negative").nullable().optional(),
    usageLimit: z.coerce.number().int().min(1, "Usage limit must be at least 1").nullable().optional(),
    perCustomerLimit: z.coerce
      .number()
      .int()
      .min(1, "Per-customer limit must be at least 1")
      .optional(),
    startsAt: z.coerce.date().nullable().optional(),
    expiresAt: z.coerce.date().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: "Provide at least one field to update",
  })
  .superRefine((value, ctx) => {
    // The merged result is unknown here (the stored row fills the gaps),
    // so only the fields present in *this* patch can be checked safely.
    if (value.discountType === "percentage" && value.discountValue !== undefined && value.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Percentage cannot exceed 100",
      });
    }
    if (value.discountType === "fixed" && value.maxDiscount !== undefined && value.maxDiscount !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["maxDiscount"],
        message: "Maximum discount only applies to percentage coupons",
      });
    }
  });

export type UpdateCouponInput = z.infer<typeof updateCouponSchema>;

/** `?q=&status=&page=&limit=` for the dashboard coupons table. */
export const listCouponsQuerySchema = z.object({
  q: z.string().trim().max(200, "Search term is too long").optional(),
  status: z.enum(["all", "active", "inactive", "expired"]).default("all"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListCouponsQuery = z.infer<typeof listCouponsQuerySchema>;

/**
 * Lenient `?q=&status=&page=&limit=` parse for the dashboard page —
 * API routes parse strictly (400), a page must never 500 because
 * someone edited the address bar.
 */
export function parseCouponsQuery(raw: Record<string, string>): ListCouponsQuery {
  const result: ListCouponsQuery = listCouponsQuerySchema.parse({});

  for (const key of Object.keys(listCouponsQuerySchema.shape) as (keyof ListCouponsQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = listCouponsQuerySchema.safeParse({ [key]: value });
    if (parsed.success) Object.assign(result, parsed.data);
  }

  return result;
}

/** Checkout coupon box: `{ code }` only — money is never in the body. */
export const validateCouponSchema = z.object({
  code: codeSchema,
});

export type ValidateCouponInput = z.infer<typeof validateCouponSchema>;

/** Shared id param for `/api/admin/coupons/[id]`. */
export const couponIdParamSchema = z.object({ id: objectIdSchema });
