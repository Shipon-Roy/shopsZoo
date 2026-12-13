"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useFieldArray, useForm, useWatch, type FieldPath } from "react-hook-form";
import { ZodError } from "zod";
import { z } from "zod";

import { Field } from "@/components/dashboard/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { PRODUCT_STATUSES, type ProductStatus } from "@/config/constants";
import { deriveFromVariants } from "@/lib/catalog/variants";
import {
  createProductSchema,
  updateProductSchema,
} from "@/lib/validations/admin.schema";
import { api, getApiErrorMessage, getApiFieldErrors } from "@/lib/utils/api-client";
import type { AdminProductDetail, TaxonomyOption } from "@/services/product-admin.service";

/**
 * Create / edit form for a product.
 *
 * Validation runs twice on purpose:
 *  1. `productFormSchema` (via the RHF resolver) gives instant, field-level
 *     feedback while typing;
 *  2. the shared API schema (`createProductSchema` / `updateProductSchema`)
 *     is the authority applied to the payload right before the request, so
 *     the client can never send something the server would reject for a
 *     different reason (defaults, uppercase SKU, compare-at cross-check).
 *
 * Numeric inputs use `setValueAs` so an empty box becomes `undefined`
 * (optional) rather than `0`, which would silently create a free product.
 */

const STATUS_LABEL: Record<ProductStatus, string> = {
  draft: "Draft — hidden from the storefront",
  published: "Published — visible to customers",
  archived: "Archived — hidden and read-only",
};

function toNumber(value: unknown): number | undefined {
  // `setValueAs` also runs over `defaultValues`, which are already numbers.
  if (typeof value === "number") return value;
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function toOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** Empty box → `undefined` (optional), everything else → a number. */
function toOptionalNumber(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

/**
 * Formats a stored Date for `<input type="datetime-local">`
 * (local wall-clock, no timezone suffix). Absent/invalid → undefined,
 * which renders an empty box = "no schedule".
 */
function toDatetimeLocal(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Turns the comma-separated text box into the array the API expects.
 *
 * Runs as RHF's `setValueAs`, so it also receives `defaultValues` (already
 * an array) — those pass straight through.
 */
function splitTags(value: unknown): string[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  return [...new Set(value.split(",").map((tag) => tag.trim()).filter(Boolean))];
}

/**
 * Variant rows as the editor holds them.
 *
 * Plain numbers (not `z.coerce`): RHF hands over numbers via `setValueAs`,
 * which keeps the input type free of `unknown` and gives a real message
 * for an empty box instead of a coerced `NaN`. The payload is re-parsed
 * through `createProductSchema` / `updateProductSchema` right before the
 * request, so the server's coercion (SKU upper-casing, defaults) still
 * applies.
 */
const formVariantSchema = z.object({
  /** Kept across saves so an existing option keeps its cart lines. */
  id: z.string().optional(),
  label: z.string().trim().min(1, "Label is required").max(120, "Label is too long"),
  sku: z.string().trim().max(64, "SKU is too long").optional(),
  price: z
    .number({ error: "Price is required" })
    .min(0, "Price cannot be negative")
    .max(100_000_000, "Price is too high"),
  compareAtPrice: z
    .number({ error: "Enter a valid compare-at price" })
    .min(0, "Price cannot be negative")
    .max(100_000_000, "Price is too high")
    .optional(),
  stock: z
    .number({ error: "Stock is required" })
    .int("Stock must be a whole number")
    .min(0, "Stock cannot be negative"),
  isActive: z.boolean(),
});

const productFormSchema = createProductSchema.safeExtend({
  category: z
    .string()
    .trim()
    .min(1, "Choose a category")
    .regex(/^[0-9a-fA-F]{24}$/, "Choose a category"),
  // Plain numbers (not `z.coerce`): RHF hands over a number via setValueAs,
  // which keeps the form's input type free of `unknown` and gives real
  // messages for empty boxes instead of coerced zeros.
  price: z
    .number({ error: "Price is required" })
    .min(0, "Price cannot be negative")
    .max(100_000_000, "Price is too high"),
  compareAtPrice: z
    .number({ error: "Enter a valid compare-at price" })
    .min(0, "Price cannot be negative")
    .max(100_000_000, "Price is too high")
    .optional(),
  stock: z
    .number({ error: "Stock is required" })
    .int("Stock must be a whole number")
    .min(0, "Stock cannot be negative"),
  variants: z.array(formVariantSchema).max(50, "At most 50 variants"),
  lowStockThreshold: z
    .number({ error: "Threshold is required" })
    .int("Threshold must be a whole number")
    .min(0, "Threshold cannot be negative")
    .max(1000, "Threshold is too high"),
});

type ProductFormValues = z.input<typeof productFormSchema>;
type ProductFormOutput = z.output<typeof productFormSchema>;

interface BaseProps {
  categories: TaxonomyOption[];
  brands: TaxonomyOption[];
  /** Whether the actor may publish — the status select is hidden without it. */
  canPublish: boolean;
}

type ProductFormProps = BaseProps &
  ({ mode: "create"; product?: undefined } | { mode: "edit"; product: AdminProductDetail });

export function ProductForm(props: ProductFormProps) {
  const { mode, categories, brands, canPublish } = props;
  const product = props.product;
  const router = useRouter();

  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ProductFormValues, unknown, ProductFormOutput>({
    resolver: zodResolver(productFormSchema),
    defaultValues: {
      name: product?.name ?? "",
      // Blank means "derive on create" / "keep the current one on edit".
      slug: product?.slug,
      description: product?.description ?? "",
      category: product?.category?.id ?? "",
      brand: product?.brand?.id,
      sku: product?.sku,
      price: product?.price,
      compareAtPrice: product?.compareAtPrice,
      stock: product?.stock ?? 0,
      tags: product?.tags ?? [],
      status: product?.status ?? "draft",
      publishAt: toDatetimeLocal(product?.publishAt),
      isFeatured: product?.isFeatured ?? false,
      // Phase 13: options, SEO overrides and the low-stock trigger.
      variants: product?.variants ?? [],
      seo: {
        title: product?.seo?.title ?? "",
        description: product?.seo?.description ?? "",
      },
      lowStockThreshold: product?.lowStockThreshold ?? 5,
    },
  });

  // Phase 13: the option rows are a dynamic array, and the money/stock
  // boxes mirror whatever the active options add up to.
  const variantFields = useFieldArray({ control, name: "variants" });
  const watchedVariants = useWatch({
    control,
    name: "variants",
    defaultValue: product?.variants ?? [],
  });
  const seo = useWatch({ control, name: "seo" });
  const derived = deriveFromVariants(watchedVariants);
  const hasVariants = watchedVariants.length > 0;

  const derivedPrice = derived?.price;
  const derivedStock = derived?.stock;
  const derivedCompareAt = derived?.compareAtPrice;

  // Keep the read-only boxes honest while the operator edits options.
  // Primitive deps: the derived object is rebuilt on every render, so
  // depending on it would re-run the effect forever.
  useEffect(() => {
    if (derivedPrice === undefined || derivedStock === undefined) return;
    setValue("price", derivedPrice);
    setValue("stock", derivedStock);
    setValue("compareAtPrice", derivedCompareAt);
  }, [derivedPrice, derivedStock, derivedCompareAt, setValue]);

  function addVariant() {
    variantFields.append({ label: "", price: 0, stock: 0, isActive: true });
  }

  function applyServerErrors(error: unknown) {
    const fieldErrors = getApiFieldErrors(error);
    for (const [path, message] of Object.entries(fieldErrors)) {
      setError(path as FieldPath<ProductFormValues>, { type: "server", message });
    }
    if (Object.keys(fieldErrors).length === 0) {
      setFormError(getApiErrorMessage(error));
    }
  }

  async function onSubmit(values: ProductFormOutput) {
    setFormError(null);
    setNotice(null);

    // With options present the money/stock fields are *derived* (see
    // `deriveFromVariants`), so the boxes above are read-only and their
    // stale values are replaced here — otherwise an empty disabled box
    // would fail the "price is required" rule on create.
    const variants = values.variants ?? [];
    const derived = deriveFromVariants(variants);

    try {
      if (mode === "create") {
        const payload = createProductSchema.parse({
          ...values,
          variants,
          price: derived ? derived.price : values.price,
          stock: derived ? derived.stock : values.stock,
          compareAtPrice: derived ? derived.compareAtPrice : values.compareAtPrice,
        });
        await api.post("/admin/products", payload);
        router.push("/dashboard/products");
        router.refresh();
        return;
      }

      // Unreachable in practice: the "edit" variant always carries a product.
      if (!product) return;

      const payload = updateProductSchema.parse({
        name: values.name,
        slug: values.slug,
        description: values.description,
        category: values.category,
        price: derived ? derived.price : values.price,
        stock: derived ? derived.stock : values.stock,
        tags: values.tags,
        isFeatured: values.isFeatured,
        // Phase 13 — always sent so an emptied block really clears.
        variants,
        seo: values.seo,
        lowStockThreshold: values.lowStockThreshold,
        // An emptied optional field must be *cleared*, not left untouched.
        ...(values.brand
          ? { brand: values.brand }
          : product.brand
            ? { clearBrand: true }
            : {}),
        ...(values.sku
          ? { sku: values.sku }
          : product.sku
            ? { clearSku: true }
            : {}),
        // In derived mode the option list owns the compare-at price, so
        // only classic products negotiate it here.
        ...(derived
          ? {}
          : values.compareAtPrice !== undefined
            ? { compareAtPrice: values.compareAtPrice }
            : product.compareAtPrice !== undefined
              ? { clearCompareAtPrice: true }
              : {}),
        // An emptied schedule must be *cleared*, not left untouched.
        ...(values.publishAt
          ? { publishAt: values.publishAt }
          : product.publishAt
            ? { clearSchedule: true }
            : {}),
      });

      await api.patch(`/admin/products/${product.id}`, payload);
      setNotice("Product saved.");
      router.refresh();
    } catch (error) {
      if (error instanceof ZodError) {
        // Our own payload parse failed — that is a client/server schema
        // mismatch, not something the user can fix by retyping.
        setFormError("The form could not be submitted — please reload the page.");
        return;
      }
      applyServerErrors(error);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5">
      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {formError}
        </div>
      ) : null}
      {notice ? (
        <div
          role="status"
          className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-600 dark:text-emerald-400"
        >
          {notice}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Field
          label="Name"
          htmlFor="name"
          error={errors.name?.message}
          className="md:col-span-2"
        >
          <Input
            id="name"
            placeholder="Samsung Galaxy S24"
            aria-invalid={errors.name ? true : undefined}
            {...register("name")}
          />
        </Field>

        <Field
          label="Slug"
          htmlFor="slug"
          hint={
            mode === "create"
              ? "Leave blank to generate it from the name."
              : "Leave blank to keep the current slug."
          }
          error={errors.slug?.message}
        >
          <Input
            id="slug"
            placeholder="samsung-galaxy-s24"
            aria-invalid={errors.slug ? true : undefined}
            {...register("slug", { setValueAs: toOptionalString })}
          />
        </Field>

        <Field
          label="SKU"
          htmlFor="sku"
          hint="Leave blank for no SKU."
          error={errors.sku?.message}
        >
          <Input
            id="sku"
            placeholder="SKU-001"
            aria-invalid={errors.sku ? true : undefined}
            {...register("sku")}
          />
        </Field>

        <Field label="Category" htmlFor="category" error={errors.category?.message}>
          <NativeSelect
            id="category"
            aria-invalid={errors.category ? true : undefined}
            {...register("category")}
          >
            <option value="">Select a category</option>
            {categories.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
                {option.isActive ? "" : " (inactive)"}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field label="Brand" htmlFor="brand" hint="Optional." error={errors.brand?.message}>
          <NativeSelect id="brand" {...register("brand", { setValueAs: toOptionalString })}>
            <option value="">No brand</option>
            {brands.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
                {option.isActive ? "" : " (inactive)"}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field
          label="Price (৳)"
          htmlFor="price"
          hint={hasVariants ? "Derived from the options below." : undefined}
          error={errors.price?.message}
        >
          <Input
            id="price"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            placeholder="0"
            readOnly={hasVariants}
            aria-invalid={errors.price ? true : undefined}
            {...register("price", { setValueAs: toNumber })}
          />
        </Field>

        <Field
          label="Compare-at price (৳)"
          htmlFor="compareAtPrice"
          hint={
            hasVariants
              ? "Derived from the options below."
              : "Optional — must be higher than the price."
          }
          error={errors.compareAtPrice?.message}
        >
          <Input
            id="compareAtPrice"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            placeholder="—"
            readOnly={hasVariants}
            aria-invalid={errors.compareAtPrice ? true : undefined}
            {...register("compareAtPrice", { setValueAs: toOptionalNumber })}
          />
        </Field>

        <Field
          label="Stock"
          htmlFor="stock"
          hint={hasVariants ? "Sum of the active options below." : undefined}
          error={errors.stock?.message}
        >
          <Input
            id="stock"
            type="number"
            inputMode="numeric"
            step={1}
            min={0}
            placeholder="0"
            readOnly={hasVariants}
            aria-invalid={errors.stock ? true : undefined}
            {...register("stock", { setValueAs: toNumber })}
          />
        </Field>

        <Field
          label="Low-stock alert"
          htmlFor="lowStockThreshold"
          hint="Staff get a notification at or below this level (0–1000)."
          error={errors.lowStockThreshold?.message}
        >
          <Input
            id="lowStockThreshold"
            type="number"
            inputMode="numeric"
            step={1}
            min={0}
            max={1000}
            placeholder="5"
            aria-invalid={errors.lowStockThreshold ? true : undefined}
            {...register("lowStockThreshold", { setValueAs: toNumber })}
          />
        </Field>

        <Field
          label="Tags"
          htmlFor="tags"
          hint="Comma separated, up to 15."
          error={errors.tags?.message}
        >
          <Input
            id="tags"
            placeholder="phone, android, 5g"
            {...register("tags", { setValueAs: splitTags })}
          />
        </Field>

        <Field
          label="Description"
          htmlFor="description"
          error={errors.description?.message}
          className="md:col-span-2"
        >
          <Textarea
            id="description"
            rows={6}
            placeholder="What makes this product worth buying?"
            aria-invalid={errors.description ? true : undefined}
            {...register("description")}
          />
        </Field>

        {/* --- Phase 13: sellable options ---------------------------- */}
        <div className="space-y-3 rounded-lg border p-4 md:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-sm font-medium">Options</h3>
              <p className="text-xs text-muted-foreground">
                Add options such as “Large / Red” or “250g”. Price and stock above
                follow the options marked <em>for sale</em>; with no options this stays
                a single-SKU product.
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={addVariant}>
              <Plus className="size-4" data-slot="icon" />
              Add option
            </Button>
          </div>

          {variantFields.fields.length === 0 ? (
            <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">
              No options yet — one price, one stock count.
            </p>
          ) : (
            <ul className="space-y-3">
              {variantFields.fields.map((row, index) => (
                <li key={row.id} className="space-y-3 rounded-md border p-3">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Field
                      label="Label"
                      htmlFor={`variants.${index}.label`}
                      error={errors.variants?.[index]?.label?.message}
                    >
                      <Input
                        id={`variants.${index}.label`}
                        placeholder="Large / Red"
                        aria-invalid={errors.variants?.[index]?.label ? true : undefined}
                        {...register(`variants.${index}.label`)}
                      />
                    </Field>

                    <Field
                      label="SKU"
                      htmlFor={`variants.${index}.sku`}
                      hint="Optional."
                      error={errors.variants?.[index]?.sku?.message}
                    >
                      <Input
                        id={`variants.${index}.sku`}
                        placeholder="SKU-LR"
                        {...register(`variants.${index}.sku`, { setValueAs: toOptionalString })}
                      />
                    </Field>

                    <Field
                      label="Price (৳)"
                      htmlFor={`variants.${index}.price`}
                      error={errors.variants?.[index]?.price?.message}
                    >
                      <Input
                        id={`variants.${index}.price`}
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min={0}
                        placeholder="0"
                        aria-invalid={errors.variants?.[index]?.price ? true : undefined}
                        {...register(`variants.${index}.price`, { setValueAs: toNumber })}
                      />
                    </Field>

                    <Field
                      label="Compare-at (৳)"
                      htmlFor={`variants.${index}.compareAtPrice`}
                      hint="Optional."
                      error={errors.variants?.[index]?.compareAtPrice?.message}
                    >
                      <Input
                        id={`variants.${index}.compareAtPrice`}
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min={0}
                        placeholder="—"
                        {...register(`variants.${index}.compareAtPrice`, {
                          setValueAs: toOptionalNumber,
                        })}
                      />
                    </Field>

                    <Field
                      label="Stock"
                      htmlFor={`variants.${index}.stock`}
                      error={errors.variants?.[index]?.stock?.message}
                    >
                      <Input
                        id={`variants.${index}.stock`}
                        type="number"
                        inputMode="numeric"
                        step={1}
                        min={0}
                        placeholder="0"
                        aria-invalid={errors.variants?.[index]?.stock ? true : undefined}
                        {...register(`variants.${index}.stock`, { setValueAs: toNumber })}
                      />
                    </Field>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        {...register(`variants.${index}.isActive`)}
                      />
                      For sale
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => variantFields.remove(index)}
                    >
                      <Trash2 className="size-4" data-slot="icon" />
                      Remove
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* --- Phase 13: search preview ----------------------------- */}
        <div className="space-y-3 rounded-lg border p-4 md:col-span-2">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">Search preview</h3>
            <p className="text-xs text-muted-foreground">
              Overrides what Google shows for this product. Leave blank to fall back to
              the name and description.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label="SEO title"
              htmlFor="seo.title"
              hint={`${(seo?.title ?? "").length}/70`}
              error={errors.seo?.title?.message}
            >
              <Input
                id="seo.title"
                maxLength={70}
                placeholder="Buy Samsung Galaxy S24 online"
                {...register("seo.title")}
              />
            </Field>

            <Field
              label="SEO description"
              htmlFor="seo.description"
              hint={`${(seo?.description ?? "").length}/160`}
              error={errors.seo?.description?.message}
            >
              <Textarea
                id="seo.description"
                rows={2}
                maxLength={160}
                placeholder="One or two sentences that make people click."
                {...register("seo.description")}
              />
            </Field>
          </div>
        </div>

        {mode === "create" && canPublish ? (
          <Field label="Status" htmlFor="status" error={errors.status?.message}>
            <NativeSelect id="status" {...register("status")}>
              {PRODUCT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABEL[status]}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : null}

        {canPublish ? (
          <Field
            label="Schedule publish"
            htmlFor="publishAt"
            hint="Draft only — the product goes live automatically at this time. Leave empty for no schedule."
            error={errors.publishAt?.message}
          >
            <Input
              id="publishAt"
              type="datetime-local"
              aria-invalid={errors.publishAt ? true : undefined}
              {...register("publishAt")}
            />
          </Field>
        ) : null}

        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            {...register("isFeatured")}
          />
          Featured product
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <Save className="size-4" data-slot="icon" />
          )}
          {mode === "create" ? "Create product" : "Save changes"}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        {mode === "edit" && !canPublish ? (
          <p className="text-xs text-muted-foreground">
            Status changes need the <code>products:publish</code> permission.
          </p>
        ) : null}
      </div>
    </form>
  );
}
