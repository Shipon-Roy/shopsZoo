"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { ZodError } from "zod";
import { z } from "zod";

import { Field } from "@/components/dashboard/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { PRODUCT_STATUSES, type ProductStatus } from "@/config/constants";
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
    handleSubmit,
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
    },
  });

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

    try {
      if (mode === "create") {
        const payload = createProductSchema.parse(values);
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
        price: values.price,
        stock: values.stock,
        tags: values.tags,
        isFeatured: values.isFeatured,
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
        ...(values.compareAtPrice !== undefined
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

        <Field label="Price (৳)" htmlFor="price" error={errors.price?.message}>
          <Input
            id="price"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            placeholder="0"
            aria-invalid={errors.price ? true : undefined}
            {...register("price", { setValueAs: toNumber })}
          />
        </Field>

        <Field
          label="Compare-at price (৳)"
          htmlFor="compareAtPrice"
          hint="Optional — must be higher than the price."
          error={errors.compareAtPrice?.message}
        >
          <Input
            id="compareAtPrice"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            placeholder="—"
            aria-invalid={errors.compareAtPrice ? true : undefined}
            {...register("compareAtPrice", { setValueAs: toNumber })}
          />
        </Field>

        <Field label="Stock" htmlFor="stock" error={errors.stock?.message}>
          <Input
            id="stock"
            type="number"
            inputMode="numeric"
            step={1}
            min={0}
            placeholder="0"
            aria-invalid={errors.stock ? true : undefined}
            {...register("stock", { setValueAs: toNumber })}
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
