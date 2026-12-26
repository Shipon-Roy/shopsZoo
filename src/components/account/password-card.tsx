"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound, Loader2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  api,
  getApiErrorMessage,
  getApiFieldErrors,
} from "@/lib/utils/api-client";
import { passwordSchema } from "@/lib/validations/auth.schema";

/**
 * Shared self-service password form (customer `/account`, staff
 * `/dashboard/account` and `/dashboard/settings`).
 *
 * Calls `POST /api/account/password`, which re-verifies the current
 * password server-side, applies the shared policy and never logs the
 * password values. Nothing is stored client-side.
 */

const passwordFormSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, "Enter your current password")
      .max(72, "Password must be at most 72 characters"),
    newPassword: passwordSchema,
    confirm: z.string().min(1, "Confirm your new password"),
  })
  .refine((value) => value.newPassword === value.confirm, {
    message: "Passwords do not match",
    path: ["confirm"],
  })
  .refine((value) => value.newPassword !== value.currentPassword, {
    message: "New password must differ from the current one",
    path: ["newPassword"],
  });

type PasswordFormValues = z.input<typeof passwordFormSchema>;

const DEFAULT_DESCRIPTION =
  "Change your sign-in password. You will need your current one, and the new password must differ from it.";

export function PasswordCard({
  idPrefix = "account",
  description = DEFAULT_DESCRIPTION,
}: {
  /** Prefix for input ids so multiple forms on one page never collide. */
  idPrefix?: string;
  description?: string;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordFormSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirm: "",
    },
  });

  function applyServerErrors(error: unknown) {
    const fieldErrors = getApiFieldErrors(error);
    for (const [path, message] of Object.entries(fieldErrors)) {
      setError(path as keyof PasswordFormValues, { type: "server", message });
    }
    if (Object.keys(fieldErrors).length === 0) {
      setFormError(getApiErrorMessage(error));
    }
  }

  async function onSubmit(values: PasswordFormValues) {
    setFormError(null);
    setNotice(null);
    try {
      const payload = passwordFormSchema.parse(values);
      await api.post("/account/password", {
        currentPassword: payload.currentPassword,
        newPassword: payload.newPassword,
      });
      setNotice("Password changed. Use it the next time you sign in.");
      reset();
    } catch (error) {
      applyServerErrors(error);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-4" aria-hidden="true" />
          Password
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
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

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-current-password`}>Current password</Label>
              <Input
                id={`${idPrefix}-current-password`}
                type="password"
                autoComplete="current-password"
                aria-invalid={errors.currentPassword ? true : undefined}
                {...register("currentPassword")}
              />
              {errors.currentPassword ? (
                <p role="alert" className="text-xs text-destructive">
                  {errors.currentPassword.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-new-password`}>New password</Label>
              <Input
                id={`${idPrefix}-new-password`}
                type="password"
                autoComplete="new-password"
                aria-invalid={errors.newPassword ? true : undefined}
                {...register("newPassword")}
              />
              {errors.newPassword ? (
                <p role="alert" className="text-xs text-destructive">
                  {errors.newPassword.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-confirm-password`}>
                Confirm new password
              </Label>
              <Input
                id={`${idPrefix}-confirm-password`}
                type="password"
                autoComplete="new-password"
                aria-invalid={errors.confirm ? true : undefined}
                {...register("confirm")}
              />
              {errors.confirm ? (
                <p role="alert" className="text-xs text-destructive">
                  {errors.confirm.message}
                </p>
              ) : null}
            </div>
          </div>

          <div className="border-t pt-4">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? (
                <Loader2 className="size-4 animate-spin" data-slot="icon" />
              ) : (
                <KeyRound className="size-4" data-slot="icon" />
              )}
              Change password
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
