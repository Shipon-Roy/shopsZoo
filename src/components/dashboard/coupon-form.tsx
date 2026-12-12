"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Save, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch, type FieldPath } from "react-hook-form";
import { ZodError, z } from "zod";

import { Field } from "@/components/dashboard/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  createCouponSchema,
  updateCouponSchema,
} from "@/lib/validations/coupon.schema";
import { api, getApiErrorMessage, getApiFieldErrors } from "@/lib/utils/api-client";
import type { AdminCouponDTO } from "@/services/coupons.service";

/**
 * Create / edit form for `/dashboard/coupons`.
 *
 * The resolver mirrors the API schema field-for-field (with plain
 * `z.number()` so RHF's input type stays free of `unknown`), then the
 * submit path parses the *payload* with the real API schema — the
 * client can never send a shape the server would reject. Dates travel
 * as `datetime-local` strings and are converted here; money travels as
 * numbers the server recomputes anyway.
 */

const couponFormSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(3, "Code must be at least 3 characters")
      .max(40, "Code is too long")
      .regex(
        /^[A-Za-z0-9_-]+$/,
        "Code may contain letters, numbers, dashes and underscores",
      ),
    description: z.string().trim().max(200, "Description is too long"),
    discountType: z.enum(["fixed", "percentage"]),
    discountValue: z
      .number({ error: "Discount value is required" })
      .min(0.01, "Discount value must be greater than zero"),
    minOrderAmount: z
      .number({ error: "Minimum order is required" })
      .min(0, "Minimum order cannot be negative"),
    maxDiscount: z.number().min(0, "Maximum discount cannot be negative").nullable(),
    usageLimit: z
      .number()
      .int("Usage limit must be a whole number")
      .min(1, "Usage limit must be at least 1")
      .nullable(),
    perCustomerLimit: z
      .number({ error: "Per-customer limit is required" })
      .int("Per-customer limit must be a whole number")
      .min(1, "Per-customer limit must be at least 1"),
    startsAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    isActive: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.discountType === "percentage" && value.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Percentage cannot exceed 100",
      });
    }
    if (value.discountType === "fixed" && value.maxDiscount != null) {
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

type CouponFormValues = z.input<typeof couponFormSchema>;
type CouponFormOutput = z.output<typeof couponFormSchema>;

/** `datetime-local` needs local wall-clock text, no timezone suffix. */
function toLocalInput(value?: Date | string): string {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toNumber(value: unknown): number {
  if (typeof value === "string" && value.trim() === "") return Number.NaN;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function toNullableDate(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  return value;
}

interface CouponFormProps {
  /** Present when editing; absent when creating. */
  initial?: AdminCouponDTO;
}

export function CouponForm({ initial }: CouponFormProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<CouponFormValues, unknown, CouponFormOutput>({
    resolver: zodResolver(couponFormSchema),
    defaultValues: {
      code: initial?.code ?? "",
      description: initial?.description ?? "",
      discountType: initial?.discountType ?? "fixed",
      discountValue: initial?.discountValue ?? 0,
      minOrderAmount: initial?.minOrderAmount ?? 0,
      maxDiscount: initial?.maxDiscount ?? null,
      usageLimit: initial?.usageLimit ?? null,
      perCustomerLimit: initial?.perCustomerLimit ?? 1,
      startsAt: toLocalInput(initial?.startsAt),
      expiresAt: toLocalInput(initial?.expiresAt),
      isActive: initial?.isActive ?? true,
    },
  });

  const discountType = useWatch({ control, name: "discountType" });

  function applyServerErrors(error: unknown) {
    const fieldErrors = getApiFieldErrors(error);
    for (const [path, message] of Object.entries(fieldErrors)) {
      setError(path as FieldPath<CouponFormValues>, { type: "server", message });
    }
    if (Object.keys(fieldErrors).length === 0) {
      setFormError(getApiErrorMessage(error));
    }
  }

  async function onSubmit(values: CouponFormOutput) {
    setFormError(null);
    setNotice(null);

    try {
      if (initial) {
        // Blank nullable field = clear it (`null`), which the update
        // schema treats as "remove the stored value".
        const payload = updateCouponSchema.parse({
          code: values.code,
          description: values.description,
          discountType: values.discountType,
          discountValue: values.discountValue,
          minOrderAmount: values.minOrderAmount,
          maxDiscount: values.maxDiscount,
          usageLimit: values.usageLimit,
          perCustomerLimit: values.perCustomerLimit,
          startsAt: values.startsAt ? new Date(values.startsAt) : null,
          expiresAt: values.expiresAt ? new Date(values.expiresAt) : null,
          isActive: values.isActive,
        });
        await api.patch(`/admin/coupons/${initial.id}`, payload);
        setNotice("Saved.");
        router.refresh();
        return;
      }

      const payload = createCouponSchema.parse({
        code: values.code,
        description: values.description || undefined,
        discountType: values.discountType,
        discountValue: values.discountValue,
        minOrderAmount: values.minOrderAmount,
        maxDiscount: values.maxDiscount ?? undefined,
        usageLimit: values.usageLimit ?? undefined,
        perCustomerLimit: values.perCustomerLimit,
        startsAt: values.startsAt ? new Date(values.startsAt) : undefined,
        expiresAt: values.expiresAt ? new Date(values.expiresAt) : undefined,
        isActive: values.isActive,
      });
      await api.post("/admin/coupons", payload);

      // Drop `?new=1` so the panel closes and the table shows the new row.
      router.push("/dashboard/coupons");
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
          {initial ? `Edit coupon ${initial.code}` : "New coupon"}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => router.push("/dashboard/coupons")}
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
        <Field
          label="Code"
          htmlFor="code"
          hint="What the customer types at checkout."
          error={errors.code?.message}
        >
          <Input
            id="code"
            placeholder="SAVE10"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={errors.code ? true : undefined}
            {...register("code")}
          />
        </Field>

        <Field label="Discount type" htmlFor="discountType" error={errors.discountType?.message}>
          <NativeSelect
            id="discountType"
            aria-invalid={errors.discountType ? true : undefined}
            {...register("discountType")}
          >
            <option value="fixed">Fixed amount (৳)</option>
            <option value="percentage">Percentage (%)</option>
          </NativeSelect>
        </Field>

        <Field
          label={discountType === "percentage" ? "Discount (%)" : "Discount amount (৳)"}
          htmlFor="discountValue"
          error={errors.discountValue?.message}
        >
          <Input
            id="discountValue"
            type="number"
            inputMode="decimal"
            min={0.01}
            step="0.01"
            aria-invalid={errors.discountValue ? true : undefined}
            {...register("discountValue", { setValueAs: toNumber })}
          />
        </Field>

        <Field
          label="Minimum order (৳)"
          htmlFor="minOrderAmount"
          hint="0 = no minimum."
          error={errors.minOrderAmount?.message}
        >
          <Input
            id="minOrderAmount"
            type="number"
            inputMode="decimal"
            min={0}
            step="1"
            aria-invalid={errors.minOrderAmount ? true : undefined}
            {...register("minOrderAmount", { setValueAs: toNumber })}
          />
        </Field>

        {discountType === "percentage" ? (
          <Field
            label="Maximum discount (৳)"
            htmlFor="maxDiscount"
            hint="Optional cap on what a percentage can take off."
            error={errors.maxDiscount?.message}
          >
            <Input
              id="maxDiscount"
              type="number"
              inputMode="decimal"
              min={0}
              step="1"
              placeholder="No cap"
              aria-invalid={errors.maxDiscount ? true : undefined}
              {...register("maxDiscount", { setValueAs: toNullableNumber })}
            />
          </Field>
        ) : null}

        <Field
          label="Usage limit"
          htmlFor="usageLimit"
          hint="Total redemptions; blank = unlimited."
          error={errors.usageLimit?.message}
        >
          <Input
            id="usageLimit"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            placeholder="Unlimited"
            aria-invalid={errors.usageLimit ? true : undefined}
            {...register("usageLimit", { setValueAs: toNullableNumber })}
          />
        </Field>

        <Field
          label="Per-customer limit"
          htmlFor="perCustomerLimit"
          hint="How often one account may redeem it."
          error={errors.perCustomerLimit?.message}
        >
          <Input
            id="perCustomerLimit"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            aria-invalid={errors.perCustomerLimit ? true : undefined}
            {...register("perCustomerLimit", { setValueAs: toNumber })}
          />
        </Field>

        <Field
          label="Starts"
          htmlFor="startsAt"
          hint="Blank = available immediately."
          error={errors.startsAt?.message}
        >
          <Input
            id="startsAt"
            type="datetime-local"
            aria-invalid={errors.startsAt ? true : undefined}
            {...register("startsAt", { setValueAs: toNullableDate })}
          />
        </Field>

        <Field
          label="Expires"
          htmlFor="expiresAt"
          hint="Blank = never expires."
          error={errors.expiresAt?.message}
        >
          <Input
            id="expiresAt"
            type="datetime-local"
            aria-invalid={errors.expiresAt ? true : undefined}
            {...register("expiresAt", { setValueAs: toNullableDate })}
          />
        </Field>

        <Field
          label="Description"
          htmlFor="description"
          hint="Optional — shown to staff in the table."
          error={errors.description?.message}
          className="md:col-span-2"
        >
          <Textarea
            id="description"
            rows={2}
            placeholder="10% off first order"
            {...register("description")}
          />
        </Field>

        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            {...register("isActive")}
          />
          Active — customers may redeem it
        </label>
      </div>

      <div className="flex items-center gap-2 border-t pt-4">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <Save className="size-4" data-slot="icon" />
          )}
          {initial ? "Save changes" : "Create coupon"}
        </Button>
      </div>
    </form>
  );
}
