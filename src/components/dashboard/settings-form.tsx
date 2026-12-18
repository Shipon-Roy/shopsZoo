"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { ZodError, z } from "zod";

import { Field } from "@/components/dashboard/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { updateSettingsSchema } from "@/lib/validations/settings.schema";
import {
  api,
  getApiErrorMessage,
  getApiFieldErrors,
} from "@/lib/utils/api-client";

const settingsFormSchema = z.object({
  storeName: z
    .string()
    .trim()
    .min(2, "Store name must be at least 2 characters")
    .max(60, "Store name is too long"),
  tagline: z.string().trim().max(160, "Tagline is too long"),
  supportEmail: z
    .string()
    .trim()
    .max(254, "Email is too long")
    .refine(
      (value) => value === "" || z.email().safeParse(value).success,
      "Enter a valid email address",
    ),
  supportPhone: z
    .string()
    .trim()
    .max(20, "Phone is too long")
    .refine(
      (value) => value === "" || /^[0-9+\-()\s]{7,20}$/.test(value),
      "Enter a valid phone number",
    ),
  address: z.string().trim().max(200, "Address is too long"),
  announcement: z.string().trim().max(200, "Announcement is too long"),
});

type SettingsFormValues = z.input<typeof settingsFormSchema>;
type SettingsFormOutput = z.output<typeof settingsFormSchema>;

interface SettingsFormProps {
  initial: {
    storeName: string;
    tagline: string;
    supportEmail: string;
    supportPhone: string;
    address: string;
    announcement: string;
  };
  /** False for staff holding `settings:view` without `settings:update`. */
  canUpdate: boolean;
}

/**
 * Store settings editor. Every field is real: `storeName` brands the
 * storefront header/footer, `announcement` renders above the header,
 * `tagline` and the contact fields render in the footer.
 */
export function SettingsForm({ initial, canUpdate }: SettingsFormProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SettingsFormValues, unknown, SettingsFormOutput>({
    resolver: zodResolver(settingsFormSchema),
    defaultValues: initial,
  });

  function applyServerErrors(error: unknown) {
    const fieldErrors = getApiFieldErrors(error);
    for (const [path, message] of Object.entries(fieldErrors)) {
      setError(path as FieldPath<SettingsFormValues>, { type: "server", message });
    }
    if (Object.keys(fieldErrors).length === 0) {
      setFormError(getApiErrorMessage(error));
    }
  }

  async function onSubmit(values: SettingsFormOutput) {
    setFormError(null);
    setNotice(null);

    try {
      const payload = updateSettingsSchema.parse(values);
      await api.patch("/admin/settings", payload);
      setNotice("Settings saved.");
      router.refresh();
    } catch (error) {
      if (error instanceof ZodError) {
        setFormError("The form could not be submitted — check the fields and try again.");
        return;
      }
      applyServerErrors(error);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      {!canUpdate ? (
        <div
          role="status"
          className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
        >
          Your account can view the store settings but needs the{" "}
          <code className="font-mono text-xs">settings:update</code> permission to
          change them.
        </div>
      ) : null}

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
          label="Store name"
          htmlFor="storeName"
          hint="Shown in the storefront header and footer."
          error={errors.storeName?.message}
        >
          <Input
            id="storeName"
            disabled={!canUpdate}
            aria-invalid={errors.storeName ? true : undefined}
            {...register("storeName")}
          />
        </Field>

        <Field
          label="Support email"
          htmlFor="supportEmail"
          hint="Shown in the footer. Leave blank to hide."
          error={errors.supportEmail?.message}
        >
          <Input
            id="supportEmail"
            type="email"
            disabled={!canUpdate}
            placeholder="support@example.com"
            aria-invalid={errors.supportEmail ? true : undefined}
            {...register("supportEmail")}
          />
        </Field>

        <Field
          label="Support phone"
          htmlFor="supportPhone"
          hint="Shown in the footer. Leave blank to hide."
          error={errors.supportPhone?.message}
        >
          <Input
            id="supportPhone"
            type="tel"
            disabled={!canUpdate}
            placeholder="+880 1XXX-XXXXXX"
            aria-invalid={errors.supportPhone ? true : undefined}
            {...register("supportPhone")}
          />
        </Field>

        <Field
          label="Announcement"
          htmlFor="announcement"
          hint="Optional notice bar above the storefront header."
          error={errors.announcement?.message}
        >
          <Input
            id="announcement"
            disabled={!canUpdate}
            placeholder="e.g. Free delivery this week"
            aria-invalid={errors.announcement ? true : undefined}
            {...register("announcement")}
          />
        </Field>

        <Field
          label="Tagline"
          htmlFor="tagline"
          hint="Short line under the store name in the footer."
          error={errors.tagline?.message}
          className="md:col-span-2"
        >
          <Textarea
            id="tagline"
            rows={2}
            disabled={!canUpdate}
            aria-invalid={errors.tagline ? true : undefined}
            {...register("tagline")}
          />
        </Field>

        <Field
          label="Store address"
          htmlFor="address"
          hint="Optional. Shown in the footer when set."
          error={errors.address?.message}
          className="md:col-span-2"
        >
          <Textarea
            id="address"
            rows={2}
            disabled={!canUpdate}
            aria-invalid={errors.address ? true : undefined}
            {...register("address")}
          />
        </Field>
      </div>

      {canUpdate ? (
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? (
              <Loader2 className="size-4 animate-spin" data-slot="icon" />
            ) : (
              <Save className="size-4" data-slot="icon" />
            )}
            {isSubmitting ? "Saving…" : "Save settings"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
