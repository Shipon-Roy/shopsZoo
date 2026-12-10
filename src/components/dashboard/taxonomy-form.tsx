"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Save, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { ZodError, z } from "zod";

import { Field } from "@/components/dashboard/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  createBrandSchema,
  createCategorySchema,
  updateBrandSchema,
  updateCategorySchema,
} from "@/lib/validations/admin.schema";
import { api, getApiErrorMessage, getApiFieldErrors } from "@/lib/utils/api-client";

/** The subset of a category / brand row the form needs (brands have no order). */
export interface TaxonomyRecord {
  id: string;
  name: string;
  slug: string;
  description?: string;
  isActive: boolean;
  sortOrder?: number;
}

interface TaxonomyFormProps {
  kind: "category" | "brand";
  /** Present when editing; absent when creating. */
  initial?: TaxonomyRecord;
}

/**
 * Create / edit form shared by the category and brand pages.
 *
 * The two resources have identical fields apart from `sortOrder`, so one
 * form serves both; the payload is parsed with the matching API schema so
 * the client can never send a shape the server would reject.
 */
const taxonomyFormSchema = createCategorySchema.safeExtend({
  // Plain `z.number()` (RHF supplies a number) keeps the form's input type
  // free of `unknown`, which `z.coerce` would introduce.
  sortOrder: z
    .number({ error: "Sort order is required" })
    .int("Sort order must be a whole number")
    .min(-1000, "Sort order is out of range")
    .max(1000, "Sort order is out of range"),
});

type TaxonomyFormValues = z.input<typeof taxonomyFormSchema>;
type TaxonomyFormOutput = z.output<typeof taxonomyFormSchema>;

function toNumber(value: unknown): number | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function toOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function TaxonomyForm(props: TaxonomyFormProps) {
  const { kind, initial } = props;
  const router = useRouter();
  const plural = `${kind}s`;

  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<TaxonomyFormValues, unknown, TaxonomyFormOutput>({
    resolver: zodResolver(taxonomyFormSchema),
    defaultValues: {
      name: initial?.name ?? "",
      slug: initial?.slug,
      description: initial?.description ?? "",
      isActive: initial?.isActive ?? true,
      sortOrder: initial?.sortOrder ?? 0,
    },
  });

  function applyServerErrors(error: unknown) {
    const fieldErrors = getApiFieldErrors(error);
    for (const [path, message] of Object.entries(fieldErrors)) {
      setError(path as FieldPath<TaxonomyFormValues>, { type: "server", message });
    }
    if (Object.keys(fieldErrors).length === 0) {
      setFormError(getApiErrorMessage(error));
    }
  }

  async function onSubmit(values: TaxonomyFormOutput) {
    setFormError(null);
    setNotice(null);

    try {
      if (initial) {
        if (kind === "category") {
          const payload = updateCategorySchema.parse({
            name: values.name,
            slug: values.slug,
            // `""` (rather than `undefined`) is what clears the description.
            description: values.description,
            isActive: values.isActive,
            sortOrder: values.sortOrder,
          });
          await api.patch(`/admin/categories/${initial.id}`, payload);
        } else {
          const payload = updateBrandSchema.parse({
            name: values.name,
            slug: values.slug,
            description: values.description,
            isActive: values.isActive,
          });
          await api.patch(`/admin/brands/${initial.id}`, payload);
        }

        setNotice("Saved.");
        router.refresh();
        return;
      }

      if (kind === "category") {
        const payload = createCategorySchema.parse({
          name: values.name,
          slug: values.slug,
          description: values.description,
          isActive: values.isActive,
          sortOrder: values.sortOrder,
        });
        await api.post("/admin/categories", payload);
      } else {
        const payload = createBrandSchema.parse({
          name: values.name,
          slug: values.slug,
          description: values.description,
          isActive: values.isActive,
        });
        await api.post("/admin/brands", payload);
      }

      // Drop `?new=1` so the panel closes and the table shows the new row.
      router.push(`/dashboard/${plural}`);
    } catch (error) {
      if (error instanceof ZodError) {
        setFormError("The form could not be submitted — please reload the page.");
        return;
      }
      applyServerErrors(error);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">
          {initial ? `Edit ${kind}` : `New ${kind}`}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => router.push(`/dashboard/${plural}`)}
        >
          <X className="size-4" data-slot="icon" />
          Close
        </Button>
      </div>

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
        <Field label="Name" htmlFor="name" error={errors.name?.message}>
          <Input
            id="name"
            placeholder={kind === "category" ? "Electronics" : "Samsung"}
            aria-invalid={errors.name ? true : undefined}
            {...register("name")}
          />
        </Field>

        <Field
          label="Slug"
          htmlFor="slug"
          hint={
            initial
              ? "Leave blank to keep the current slug."
              : "Leave blank to generate it from the name."
          }
          error={errors.slug?.message}
        >
          <Input
            id="slug"
            placeholder={kind === "category" ? "electronics" : "samsung"}
            aria-invalid={errors.slug ? true : undefined}
            {...register("slug", { setValueAs: toOptionalString })}
          />
        </Field>

        <Field
          label="Description"
          htmlFor="description"
          hint="Optional."
          error={errors.description?.message}
          className="md:col-span-2"
        >
          <Textarea
            id="description"
            rows={3}
            placeholder={`What belongs in this ${kind}?`}
            {...register("description")}
          />
        </Field>

        {kind === "category" ? (
          <Field
            label="Sort order"
            htmlFor="sortOrder"
            hint="Lower numbers appear first on the storefront."
            error={errors.sortOrder?.message}
          >
            <Input
              id="sortOrder"
              type="number"
              inputMode="numeric"
              step={1}
              aria-invalid={errors.sortOrder ? true : undefined}
              {...register("sortOrder", { setValueAs: toNumber })}
            />
          </Field>
        ) : null}

        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            {...register("isActive")}
          />
          Active — visible on the storefront
        </label>
      </div>

      <div className="flex items-center gap-2 border-t pt-4">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <Save className="size-4" data-slot="icon" />
          )}
          {initial ? "Save changes" : `Create ${kind}`}
        </Button>
      </div>
    </form>
  );
}
