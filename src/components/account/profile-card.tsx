"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Save, User } from "lucide-react";
import { useRouter } from "next/navigation";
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
import { api, getApiErrorMessage, getApiFieldErrors } from "@/lib/utils/api-client";

/**
 * Shared self-service profile editor (customer `/account` and staff
 * `/dashboard/account`). Calls `PATCH /api/account/profile`, which always
 * scopes the write to the signed-in account and never accepts an email.
 */

const profileFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be at most 100 characters"),
  phone: z
    .string()
    .trim()
    .max(20, "Phone number is too long")
    .regex(
      /^$|^[0-9+\-()\s]{7,20}$/,
      "Enter a valid phone number, or leave it empty to clear it",
    ),
});

type ProfileFormValues = z.input<typeof profileFormSchema>;

export interface ProfileCardProps {
  initial: {
    name: string;
    email: string;
    phone?: string;
  };
  /** Prefix for input ids so multiple forms on one page never collide. */
  idPrefix?: string;
  description?: string;
  emailNote?: string;
  /** When set, renders a read-only Role field (staff dashboard view). */
  roleLabel?: string;
}

const DEFAULT_DESCRIPTION =
  "Your name and contact number. The email is your sign-in identity and cannot be changed here.";

export function ProfileCard({
  initial,
  idPrefix = "profile",
  description = DEFAULT_DESCRIPTION,
  emailNote = "Contact support to change your email.",
  roleLabel,
}: ProfileCardProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: {
      name: initial.name,
      phone: initial.phone ?? "",
    },
  });

  function applyServerErrors(error: unknown) {
    const fieldErrors = getApiFieldErrors(error);
    for (const [path, message] of Object.entries(fieldErrors)) {
      setError(path as keyof ProfileFormValues, { type: "server", message });
    }
    if (Object.keys(fieldErrors).length === 0) {
      setFormError(getApiErrorMessage(error));
    }
  }

  async function onSubmit(values: ProfileFormValues) {
    setFormError(null);
    setNotice(null);
    try {
      const payload = profileFormSchema.parse(values);
      await api.patch("/account/profile", payload);
      setNotice("Profile saved.");
      // Re-reads the server component so the page (and dashboard shell)
      // shows the new name.
      router.refresh();
    } catch (error) {
      applyServerErrors(error);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <User className="size-4" aria-hidden="true" />
          Profile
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
              <Label htmlFor={`${idPrefix}-name`}>Full name</Label>
              <Input
                id={`${idPrefix}-name`}
                autoComplete="name"
                aria-invalid={errors.name ? true : undefined}
                {...register("name")}
              />
              {errors.name ? (
                <p role="alert" className="text-xs text-destructive">
                  {errors.name.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-phone`}>Phone (optional)</Label>
              <Input
                id={`${idPrefix}-phone`}
                type="tel"
                autoComplete="tel"
                placeholder="01712-345678"
                aria-invalid={errors.phone ? true : undefined}
                {...register("phone")}
              />
              {errors.phone ? (
                <p role="alert" className="text-xs text-destructive">
                  {errors.phone.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-email`}>Email</Label>
              <Input
                id={`${idPrefix}-email`}
                value={initial.email}
                readOnly
                disabled
                className="text-muted-foreground"
              />
              <p className="text-xs text-muted-foreground">{emailNote}</p>
            </div>

            {roleLabel ? (
              <div className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-role`}>Role</Label>
                <Input
                  id={`${idPrefix}-role`}
                  value={roleLabel}
                  readOnly
                  disabled
                  className="text-muted-foreground"
                />
                <p className="text-xs text-muted-foreground">
                  Roles and permissions are managed by a Super Admin.
                </p>
              </div>
            ) : null}
          </div>

          <div className="border-t pt-4">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? (
                <Loader2 className="size-4 animate-spin" data-slot="icon" />
              ) : (
                <Save className="size-4" data-slot="icon" />
              )}
              Save profile
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
