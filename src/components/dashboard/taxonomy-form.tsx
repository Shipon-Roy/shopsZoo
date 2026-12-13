"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Save, Trash2, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { ZodError, z } from "zod";

import { Field } from "@/components/dashboard/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { IMAGE_UPLOAD } from "@/config/constants";
import {
  createBrandSchema,
  createCategorySchema,
  updateBrandSchema,
  updateCategorySchema,
} from "@/lib/validations/admin.schema";
import {
  api,
  getApiErrorMessage,
  getApiFieldErrors,
  upload,
} from "@/lib/utils/api-client";

/** The subset of a category / brand row the form needs (brands have no order). */
export interface TaxonomyRecord {
  id: string;
  name: string;
  slug: string;
  description?: string;
  /** `null` = top-level category (categories only, Phase 13). */
  parent?: string | null;
  isActive: boolean;
  sortOrder?: number;
  /** Current cover image / logo URL, when one exists (Phase 13). */
  imageUrl?: string;
}

/** A selectable parent for the category form (already subtree-filtered). */
export interface ParentOption {
  id: string;
  name: string;
}

interface TaxonomyFormProps {
  kind: "category" | "brand";
  /** Present when editing; absent when creating. */
  initial?: TaxonomyRecord;
  /**
   * Category parents to offer — the list page passes every category
   * except the one being edited and its own descendants, so a cycle
   * cannot even be selected here (the server re-checks regardless).
   */
  parents?: ParentOption[];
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
  // The select submits `""` for "top level"; `onSubmit` folds that into
  // `null` before the API schema runs, so here it is a plain string.
  parent: z.string().optional(),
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
  const { kind, initial, parents = [] } = props;
  const router = useRouter();
  const plural = `${kind}s`;

  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // --- Phase 13: cover image / logo -------------------------------
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [imageUrl, setImageUrl] = useState<string | undefined>(initial?.imageUrl);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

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
      parent: initial?.parent ?? "",
      isActive: initial?.isActive ?? true,
      sortOrder: initial?.sortOrder ?? 0,
    },
  });

  async function onImageChange(file: File) {
    if (!initial) return;
    setImageError(null);

    if (file.size > IMAGE_UPLOAD.MAX_SIZE_BYTES) {
      const maxMb = IMAGE_UPLOAD.MAX_SIZE_BYTES / (1024 * 1024);
      setImageError(`Image must be ${maxMb} MB or smaller`);
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    setImageBusy(true);
    try {
      // `upload()` is the only client call that does not force a JSON
      // content type — the route reads a multipart body.
      const image = await upload<{ url: string }>(
        `/admin/${plural}/${initial.id}/image`,
        formData,
      );
      setImageUrl(image.url);
      router.refresh();
    } catch (error) {
      setImageError(getApiErrorMessage(error));
    } finally {
      setImageBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function removeImage() {
    if (!initial) return;
    setImageError(null);
    setImageBusy(true);
    try {
      await api.delete(`/admin/${plural}/${initial.id}/image`);
      setImageUrl(undefined);
      router.refresh();
    } catch (error) {
      setImageError(getApiErrorMessage(error));
    } finally {
      setImageBusy(false);
    }
  }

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
            // `""` → `null` promotes to top level; an id re-parents.
            parent: values.parent || null,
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
          parent: values.parent || null,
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
          <>
            <Field
              label="Parent category"
              htmlFor="parent"
              hint="Top level = shown in the main navigation."
              error={errors.parent?.message}
            >
              <NativeSelect id="parent" {...register("parent")}>
                <option value="">Top level</option>
                {parents.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>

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
          </>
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

      {/* --- Phase 13: cover image / logo (edit only) ------------- */}
      {initial ? (
        <div className="space-y-3 rounded-lg border p-4">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">
              {kind === "category" ? "Cover image" : "Logo"}
            </h3>
            <p className="text-xs text-muted-foreground">
              Shown on the storefront tiles and cards. Uploading replaces the
              current {kind === "category" ? "cover" : "logo"}.
            </p>
          </div>

          {imageError ? (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {imageError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-4">
            {imageUrl ? (
              // Served from a dynamic MongoDB-backed API path, so
              // next/image would need a remote pattern we do not have.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageUrl}
                alt={initial.name}
                className="size-16 rounded-md border bg-muted object-cover"
              />
            ) : (
              <div className="flex size-16 items-center justify-center rounded-md border border-dashed bg-muted text-muted-foreground">
                <Upload className="size-5" data-slot="icon" />
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept={IMAGE_UPLOAD.ALLOWED_MIME_TYPES.join(",")}
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void onImageChange(file);
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={imageBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                {imageBusy ? (
                  <Loader2 className="size-4 animate-spin" data-slot="icon" />
                ) : (
                  <Upload className="size-4" data-slot="icon" />
                )}
                {imageUrl ? "Replace" : "Upload"}
              </Button>
              {imageUrl ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={imageBusy}
                  onClick={() => void removeImage()}
                >
                  <Trash2 className="size-4" data-slot="icon" />
                  Remove
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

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
