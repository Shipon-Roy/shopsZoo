import { z } from "zod";

// Constants only — this module is imported by client components (RHF
// resolvers), so it must never pull in Mongoose.
import { PAGINATION, PRODUCT_STATUSES } from "@/config/constants";
import { objectIdSchema } from "./common";
import { slugSchema } from "./catalog.schema";

/**
 * Dashboard (admin) write/list schemas.
 *
 * These validate JSON bodies for `/api/admin/*`. File uploads are validated
 * separately in `src/lib/utils/image.ts` (magic bytes + dimensions), because
 * a multipart body is not JSON.
 */

const nameSchema = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(80, "Name is too long");

const descriptionSchema = z
  .string()
  .trim()
  .max(500, "Description is too long")
  .optional();

/* ------------------------------------------------------------------ */
/* Categories & brands (shared shape — brands have no sortOrder)        */
/* ------------------------------------------------------------------ */

export const createCategorySchema = z.object({
  name: nameSchema,
  /** Derived from `name` when omitted. */
  slug: slugSchema.optional(),
  description: descriptionSchema,
  /**
   * Parent category id (Phase 13). Omitted = top-level category, which
   * is what the navigation and the homepage tiles render.
   */
  parent: objectIdSchema.nullable().optional(),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(-1000).max(1000).default(0),
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const createBrandSchema = z.object({
  name: nameSchema,
  slug: slugSchema.optional(),
  description: descriptionSchema,
  isActive: z.boolean().default(true),
});

export type CreateBrandInput = z.infer<typeof createBrandSchema>;

export const updateCategorySchema = z
  .object({
    name: nameSchema.optional(),
    slug: slugSchema.optional(),
    description: z.string().trim().max(500, "Description is too long").optional(),
    /**
     * New parent (Phase 13): absent keeps the current one, `null`
     * promotes the category to the top level, an id re-parents it. The
     * service walks the chain to reject a category becoming its own
     * ancestor.
     */
    parent: objectIdSchema.nullable().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.coerce.number().int().min(-1000).max(1000).optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one field to update",
  );

export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

export const updateBrandSchema = z
  .object({
    name: nameSchema.optional(),
    slug: slugSchema.optional(),
    description: z.string().trim().max(500, "Description is too long").optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one field to update",
  );

export type UpdateBrandInput = z.infer<typeof updateBrandSchema>;

/** `?q=&status=&page=&limit=` for the dashboard taxonomy tables. */
export const listTaxonomyQuerySchema = z.object({
  q: z.string().trim().max(200, "Search term is too long").optional(),
  status: z.enum(["all", "active", "inactive"]).default("all"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListTaxonomyQuery = z.infer<typeof listTaxonomyQuerySchema>;

/* ------------------------------------------------------------------ */
/* Products                                                             */
/* ------------------------------------------------------------------ */

const priceSchema = z.coerce
  .number()
  .min(0, "Price cannot be negative")
  .max(100_000_000, "Price is too high");

const tagsSchema = z
  .array(z.string().trim().min(1, "Tags cannot be empty").max(40, "Tag is too long"))
  .max(15, "At most 15 tags")
  .default([]);

/**
 * Scheduled publish time (Phase 9, S2).
 *
 * The form sends a `datetime-local` string (empty = "no schedule"),
 * which is coerced to a Date; the "future" and "draft only" rules are
 * cross-field checks in the superRefine below.
 */
const publishAtSchema = z.preprocess(
  (value) => (value === "" || value === null ? undefined : value),
  z.coerce.date({ error: "Enter a valid date and time" }).optional(),
);

/**
 * One sellable option of a product (Phase 13).
 *
 * Labels are unique within a product (checked in the superRefine below)
 * because the cart line and the order snapshot key off the variant id —
 * two identical labels would be indistinguishable in support tickets.
 */
export const productVariantSchema = z.object({
  /**
   * Existing sub-document id on edit. Absent = a brand-new option (the
   * service generates the id), so the form can append rows while keeping
   * the ones already in a customer's cart pointing at the same option.
   */
  id: objectIdSchema.optional(),
  label: z.string().trim().min(1, "Variant label is required").max(120, "Label is too long"),
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .max(64, "SKU is too long")
    .optional(),
  price: priceSchema,
  compareAtPrice: priceSchema.optional(),
  stock: z.coerce.number().int().min(0, "Stock cannot be negative").default(0),
  isActive: z.boolean().default(true),
});

export type ProductVariantInput = z.infer<typeof productVariantSchema>;

/** Per-product SEO overrides for `generateMetadata()` (Phase 13). */
export const productSeoSchema = z.object({
  title: z
    .string()
    .trim()
    .max(70, "SEO title should be 70 characters or fewer")
    .optional(),
  description: z
    .string()
    .trim()
    .max(160, "SEO description should be 160 characters or fewer")
    .optional(),
});

export type ProductSeoInput = z.infer<typeof productSeoSchema>;

/** Per-product "only N left" trigger (Phase 13). */
export const lowStockThresholdSchema = z.coerce
  .number()
  .int("Threshold must be a whole number")
  .min(0, "Threshold cannot be negative")
  .max(1000, "Threshold is too high");

/** Rejects duplicate variant labels (case-insensitive, trimmed). */
function checkVariantLabels(
  variants: readonly { label: string }[] | undefined,
  ctx: z.RefinementCtx,
  path: readonly [string, ...(string | number)[]] = ["variants"],
): void {
  if (!variants) return;
  const seen = new Set<string>();
  variants.forEach((variant, index) => {
    const key = variant.label.trim().toLowerCase();
    if (seen.has(key)) {
      ctx.addIssue({
        code: "custom",
        path: [...path, index, "label"],
        message: "Variant labels must be unique",
      });
    }
    seen.add(key);
  });
}

export const createProductSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(200, "Name is too long"),
    /** Derived from `name` when omitted (auto-uniquified by the service). */
    slug: slugSchema.optional(),
    description: z
      .string()
      .trim()
      .min(1, "Description is required")
      .max(8000, "Description is too long"),
    category: objectIdSchema,
    brand: objectIdSchema.optional(),
    sku: z
      .string()
      .trim()
      .toUpperCase()
      .max(64, "SKU is too long")
      .optional(),
    price: priceSchema,
    compareAtPrice: priceSchema.optional(),
    stock: z.coerce.number().int().min(0, "Stock cannot be negative").default(0),
    tags: tagsSchema,
    status: z.enum(PRODUCT_STATUSES).default("draft"),
    /** When set (draft only) the product publishes itself at this time. */
    publishAt: publishAtSchema.optional(),
    isFeatured: z.boolean().default(false),
    /**
     * Sellable options (Phase 13). An empty array (or omission) keeps the
     * classic single-SKU shape; a non-empty array makes the service
     * *derive* the product-level `price` / `stock` / `compareAtPrice`
     * from the active variants.
     */
    variants: z.array(productVariantSchema).max(50, "At most 50 variants").optional(),
    /** SEO overrides; absent = fall back to name / description. */
    seo: productSeoSchema.optional(),
    lowStockThreshold: lowStockThresholdSchema.default(5),
  })
  .superRefine((value, ctx) => {
    checkVariantLabels(value.variants, ctx);

    const hasVariants = (value.variants?.length ?? 0) > 0;
    if (!hasVariants && value.compareAtPrice !== undefined && value.compareAtPrice <= value.price) {
      ctx.addIssue({
        code: "custom",
        path: ["compareAtPrice"],
        message: "Compare-at price must be higher than the selling price",
      });
    }
    if (hasVariants) {
      // Product-level price/stock are derived, so only the per-variant
      // compare-at rule applies — checked here because each variant's
      // price is visible in this payload.
      value.variants!.forEach((variant, index) => {
        if (
          variant.compareAtPrice !== undefined &&
          variant.compareAtPrice <= variant.price
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["variants", index, "compareAtPrice"],
            message: "Compare-at price must be higher than the selling price",
          });
        }
      });
    }
    if (value.publishAt !== undefined) {
      if (value.status !== "draft") {
        ctx.addIssue({
          code: "custom",
          path: ["publishAt"],
          message: "Scheduled publishing only applies to draft products",
        });
      } else if (value.publishAt.getTime() <= Date.now()) {
        ctx.addIssue({
          code: "custom",
          path: ["publishAt"],
          message: "Scheduled publish time must be in the future",
        });
      }
    }
  });

export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(200, "Name is too long").optional(),
    slug: slugSchema.optional(),
    description: z
      .string()
      .trim()
      .min(1, "Description is required")
      .max(8000, "Description is too long")
      .optional(),
    category: objectIdSchema.optional(),
    brand: objectIdSchema.optional(),
    /** Explicitly clears the brand. */
    clearBrand: z.boolean().optional(),
    sku: z
      .string()
      .trim()
      .toUpperCase()
      .max(64, "SKU is too long")
      .optional(),
    /** Explicitly clears the SKU. */
    clearSku: z.boolean().optional(),
    price: priceSchema.optional(),
    compareAtPrice: priceSchema.optional(),
    /** Explicitly clears the compare-at price. */
    clearCompareAtPrice: z.boolean().optional(),
    stock: z.coerce.number().int().min(0, "Stock cannot be negative").optional(),
    tags: z
      .array(z.string().trim().min(1, "Tags cannot be empty").max(40, "Tag is too long"))
      .max(15, "At most 15 tags")
      .optional(),
    isFeatured: z.boolean().optional(),
    /** Reschedules a draft's automatic publish (S2). */
    publishAt: publishAtSchema.optional(),
    /** Explicitly removes an existing schedule. */
    clearSchedule: z.boolean().optional(),
    /**
     * Replaces the whole variant list (Phase 13): absent keeps it, `[]`
     * turns the product back into a single-SKU row. Variant ids that are
     * not sent are treated as removed, so the form sends the full list
     * on every save.
     */
    variants: z.array(productVariantSchema).max(50, "At most 50 variants").optional(),
    /**
     * Replaces the SEO block wholesale (Phase 13): a missing key inside
     * clears that key. Absent `seo` keeps the stored block untouched.
     */
    seo: productSeoSchema.optional(),
    lowStockThreshold: lowStockThresholdSchema.optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one field to update",
  )
  .superRefine((value, ctx) => {
    checkVariantLabels(value.variants, ctx);
    value.variants?.forEach((variant, index) => {
      if (
        variant.compareAtPrice !== undefined &&
        variant.compareAtPrice <= variant.price
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["variants", index, "compareAtPrice"],
          message: "Compare-at price must be higher than the selling price",
        });
      }
    });
    // A "clear X" flag and an explicit value for X contradict each other.
    const pairs = [
      ["brand", "clearBrand"],
      ["sku", "clearSku"],
      ["compareAtPrice", "clearCompareAtPrice"],
      ["publishAt", "clearSchedule"],
    ] as const;
    for (const [valueKey, clearKey] of pairs) {
      if (value[valueKey] !== undefined && value[clearKey] === true) {
        ctx.addIssue({
          code: "custom",
          path: [clearKey],
          message: `Cannot send ${valueKey} and ${clearKey} together`,
        });
      }
    }
    // The draft-only rule is checked in the service (it needs the
    // stored status), but "must be in the future" is field-level.
    if (value.publishAt !== undefined && value.publishAt.getTime() <= Date.now()) {
      ctx.addIssue({
        code: "custom",
        path: ["publishAt"],
        message: "Scheduled publish time must be in the future",
      });
    }
  });

export type UpdateProductInput = z.infer<typeof updateProductSchema>;

/** Status is a dedicated endpoint so it can require `products:publish`. */
export const setProductStatusSchema = z.object({
  status: z.enum(PRODUCT_STATUSES),
});

export type SetProductStatusInput = z.infer<typeof setProductStatusSchema>;

/**
 * Approval workflow actions (Phase 9, S3).
 *
 * `submit` (rejected → pending) needs `products:update`; `approve` /
 * `reject` (pending → approved/rejected) need `products:approve`.
 * A rejection must say why — the note is the reviewer's feedback to
 * whoever resubmits.
 */
export const approvalActionSchema = z
  .object({
    action: z.enum(["submit", "approve", "reject"]),
    note: z
      .string()
      .trim()
      .min(1, "Note cannot be empty")
      .max(500, "Note is too long")
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.action === "reject" && value.note === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: "A rejection must explain why — add a note",
      });
    }
  });

export type ApprovalActionInput = z.infer<typeof approvalActionSchema>;

/** `?q=&status=&category=&brand=&sort=&page=&limit=` for the dashboard table. */
export const listAdminProductsQuerySchema = z.object({
  q: z.string().trim().max(200, "Search term is too long").optional(),
  status: z.enum(["all", "draft", "published", "archived"]).default("all"),
  category: slugSchema.optional(),
  brand: slugSchema.optional(),
  sort: z.enum(["updated", "recent", "name", "price"]).default("updated"),
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .default(PAGINATION.DEFAULT_LIMIT),
});

export type ListAdminProductsQuery = z.infer<typeof listAdminProductsQuerySchema>;

/** Image metadata updates (alt text / ordering) for an existing image. */
export const updateImageSchema = z
  .object({
    alt: z.string().trim().min(1, "Alt text is required").max(200, "Alt text is too long").optional(),
    sortOrder: z.coerce.number().int().min(0).max(999).optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one field to update",
  );

export type UpdateImageInput = z.infer<typeof updateImageSchema>;

/** Route param shared by every `/api/admin/.../[id]` endpoint. */
export const idParamSchema = z.object({ id: objectIdSchema });

/** Route param for `/api/admin/products/[id]/images/[imageId]`. */
export const imageParamSchema = idParamSchema.extend({ imageId: objectIdSchema });

/* ------------------------------------------------------------------ */
/* Lenient query parsing for server pages                               */
/* ------------------------------------------------------------------ */

/**
 * Parses one query-string value against a single field of `schema`.
 *
 * Used by the page-level parsers below so a hand-edited URL (or a filter
 * that went stale after an option disappeared) degrades field by field
 * instead of throwing away the whole filter set.
 */
function parseField<Schema extends z.ZodObject>(
  schema: Schema,
  key: keyof z.output<Schema>,
  raw: string,
): Partial<z.output<Schema>> | null {
  const single = schema.pick({ [key]: true } as never).safeParse({ [key]: raw });
  return single.success ? (single.data as Partial<z.output<Schema>>) : null;
}

/**
 * Page-friendly parse of `?q=&status=&category=&brand=&sort=&page=&limit=`.
 *
 * API routes parse strictly and answer 400 for bad input; a *page* must
 * never 500 because someone edited the address bar, so every field falls
 * back to its default independently.
 */
export function parseAdminProductQuery(
  raw: Record<string, string>,
): ListAdminProductsQuery {
  const result: ListAdminProductsQuery = listAdminProductsQuerySchema.parse({});

  // Walk the *schema's* keys, not `Object.keys(result)`: optional fields
  // (q, category, brand) are absent from the parsed defaults, so iterating
  // the result would silently drop them from the filter.
  for (const key of Object.keys(listAdminProductsQuerySchema.shape) as (keyof ListAdminProductsQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = parseField(listAdminProductsQuerySchema, key, value);
    if (parsed) Object.assign(result, parsed);
  }

  return result;
}

/** Page-friendly parse of the category / brand table query string. */
export function parseTaxonomyQuery(raw: Record<string, string>): ListTaxonomyQuery {
  const result: ListTaxonomyQuery = listTaxonomyQuerySchema.parse({});

  // Same optional-key pitfall as above — walk the shape, not the result.
  for (const key of Object.keys(listTaxonomyQuerySchema.shape) as (keyof ListTaxonomyQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    const parsed = parseField(listTaxonomyQuerySchema, key, value);
    if (parsed) Object.assign(result, parsed);
  }

  return result;
}
