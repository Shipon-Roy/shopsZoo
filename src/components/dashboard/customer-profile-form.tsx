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
import { updateCustomerSchema } from "@/lib/validations/customer.schema";
import { api, getApiErrorMessage, getApiFieldErrors } from "@/lib/utils/api-client";

interface CustomerProfileFormProps {
  initial: {
    id: string;
    name: string;
    phone?: string;
  };
}

type ProfileFormValues = z.input<typeof updateCustomerSchema>;
type ProfileFormOutput = z.output<typeof updateCustomerSchema>;

/**
 * Profile edit for a customer (name / phone) — the email and password
 * are never editable from here: the email is the login identity and
 * password reset is a separate flow. An empty phone field clears the
 * number (the API distinguishes `""` = clear from `undefined` = keep).
 *
 * Same RHF + Zod contract as the taxonomy form: client-side messages
 * for immediate feedback, server-side field errors mapped back onto
 * the inputs.
 */
export function CustomerProfileForm({ initial }: CustomerProfileFormProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ProfileFormValues, unknown, ProfileFormOutput>({
    resolver: zodResolver(updateCustomerSchema),
    defaultValues: {
      name: initial.name,
      phone: initial.phone ?? "",
    },
  });

  function applyServerErrors(error: unknown) {
    const fieldErrors = getApiFieldErrors(error);
    for (const [path, message] of Object.entries(fieldErrors)) {
      setError(path as FieldPath<ProfileFormValues>, { type: "server", message });
    }
    if (Object.keys(fieldErrors).length === 0) {
      setFormError(getApiErrorMessage(error));
    }
  }

  async function onSubmit(values: ProfileFormOutput) {
    setFormError(null);
    setNotice(null);

    try {
      const payload = updateCustomerSchema.parse(values);
      await api.patch(`/admin/customers/${initial.id}`, payload);
      setNotice("Saved.");
      router.refresh();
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

      <div className="space-y-4">
        <Field label="Name" htmlFor="customer-name" error={errors.name?.message}>
          <Input
            id="customer-name"
            placeholder="Customer name"
            aria-invalid={errors.name ? true : undefined}
            {...register("name")}
          />
        </Field>

        <Field
          label="Phone"
          htmlFor="customer-phone"
          hint="Leave blank to clear the number."
          error={errors.phone?.message}
        >
          <Input
            id="customer-phone"
            placeholder="01712-345678"
            aria-invalid={errors.phone ? true : undefined}
            {...register("phone")}
          />
        </Field>
      </div>

      <div className="border-t pt-4">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <Save className="size-4" data-slot="icon" />
          )}
          Save changes
        </Button>
      </div>
    </form>
  );
}
