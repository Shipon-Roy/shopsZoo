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
import { passwordSchema } from "@/lib/validations/auth.schema";
import {
  createModeratorSchema,
  setPermissionsSchema,
  updateModeratorSchema,
} from "@/lib/validations/moderator.schema";
import {
  api,
  getApiErrorMessage,
  getApiFieldErrors,
} from "@/lib/utils/api-client";

export interface PermissionGroup {
  module: string;
  permissions: Array<{ action: string; key: string; description?: string }>;
}

export interface ModeratorFormInitial {
  id: string;
  name: string;
  email: string;
  phone?: string;
  isBlocked: boolean;
  permissions: string[];
}

const moderatorBaseSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name is too long"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email("Enter a valid email address")),
  password: z.string(),
  phone: z
    .string()
    .trim()
    .max(20, "Phone is too long")
    .refine(
      (value) => value === "" || /^[0-9+\-()\s]{7,20}$/.test(value),
      "Enter a valid phone number",
    ),
  isBlocked: z.boolean(),
  permissions: z.array(z.string()),
});

function applyPasswordRule(
  values: z.infer<typeof moderatorBaseSchema>,
  ctx: z.RefinementCtx,
) {
  const parsed = passwordSchema.safeParse(values.password);
  if (!parsed.success) {
    ctx.addIssue({
      code: "custom",
      path: ["password"],
      message:
        parsed.error.issues[0]?.message ??
        "Password must be at least 8 characters with a letter and a number",
    });
  }
}

const createFormSchema = moderatorBaseSchema.superRefine(applyPasswordRule);

const editFormSchema = moderatorBaseSchema.superRefine((values, ctx) => {
  // Blank on edit means "leave the current password untouched".
  if (values.password === "") return;
  applyPasswordRule(values, ctx);
});

type ModeratorFormValues = z.input<typeof moderatorBaseSchema>;
type ModeratorFormOutput = z.output<typeof moderatorBaseSchema>;

interface ModeratorFormProps {
  catalog: PermissionGroup[];
  /** Present when editing an existing moderator; absent when creating. */
  initial?: ModeratorFormInitial;
}

/**
 * Create / edit a moderator and their permission set.
 *
 * Every write endpoint is Super Admin only server-side; this form mirrors
 * that by only being rendered for a Super Admin. Permissions are chosen
 * from the live catalog (`GET /api/permissions`), grouped by module, and
 * submitted as the full replacement set the API expects.
 */
export function ModeratorForm({ catalog, initial }: ModeratorFormProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<ModeratorFormValues, unknown, ModeratorFormOutput>({
    resolver: zodResolver(initial ? editFormSchema : createFormSchema),
    defaultValues: {
      name: initial?.name ?? "",
      email: initial?.email ?? "",
      password: "",
      phone: initial?.phone ?? "",
      isBlocked: initial?.isBlocked ?? false,
      permissions: initial?.permissions ?? [],
    },
  });

  const selected = useWatch({ control, name: "permissions" }) ?? [];

  function setPermission(key: string, checked: boolean) {
    const next = checked
      ? [...new Set([...selected, key])]
      : selected.filter((item) => item !== key);
    setValue("permissions", next, { shouldDirty: true });
  }

  function setModulePermissions(keys: string[], checked: boolean) {
    if (checked) {
      setValue("permissions", [...new Set([...selected, ...keys])], {
        shouldDirty: true,
      });
    } else {
      const removing = new Set(keys);
      setValue(
        "permissions",
        selected.filter((item) => !removing.has(item)),
        { shouldDirty: true },
      );
    }
  }

  function closeForm() {
    router.push("/dashboard/moderators");
  }

  function applyServerErrors(error: unknown) {
    const fieldErrors = getApiFieldErrors(error);
    for (const [path, message] of Object.entries(fieldErrors)) {
      setError(path as FieldPath<ModeratorFormValues>, {
        type: "server",
        message,
      });
    }
    if (Object.keys(fieldErrors).length === 0) {
      setFormError(getApiErrorMessage(error));
    }
  }

  async function onSubmit(values: ModeratorFormOutput) {
    setFormError(null);
    setNotice(null);

    try {
      if (initial) {
        const update: Record<string, unknown> = {};
        if (values.name !== initial.name) update.name = values.name;
        if (values.phone !== (initial.phone ?? "")) update.phone = values.phone;
        if (values.password !== "") update.password = values.password;
        if (values.isBlocked !== initial.isBlocked) {
          update.isBlocked = values.isBlocked;
        }

        if (Object.keys(update).length > 0) {
          await api.patch(
            `/moderators/${initial.id}`,
            updateModeratorSchema.parse(update),
          );
        }

        const before = [...initial.permissions].sort().join("|");
        const after = [...values.permissions].sort();
        if (before !== after.join("|")) {
          await api.patch(
            `/moderators/${initial.id}/permissions`,
            setPermissionsSchema.parse({ permissions: after }),
          );
        }

        closeForm();
        router.refresh();
        return;
      }

      const payload = createModeratorSchema.parse({
        name: values.name,
        email: values.email,
        password: values.password,
        phone: values.phone || undefined,
        permissions: values.permissions,
      });

      await api.post("/moderators", payload);
      closeForm();
      router.refresh();
    } catch (error) {
      if (error instanceof ZodError) {
        setFormError(
          error.issues[0]?.message ?? "The form could not be submitted.",
        );
        return;
      }
      applyServerErrors(error);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">
          {initial ? `Edit ${initial.name}` : "New moderator"}
        </h2>
        <Button type="button" variant="ghost" size="sm" onClick={closeForm}>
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
        <Field label="Name" htmlFor="moderator-name" error={errors.name?.message}>
          <Input
            id="moderator-name"
            placeholder="Moderator name"
            autoComplete="off"
            aria-invalid={errors.name ? true : undefined}
            {...register("name")}
          />
        </Field>

        <Field
          label="Email"
          htmlFor="moderator-email"
          hint={
            initial
              ? "Email is the sign-in identity and cannot be changed here."
              : undefined
          }
          error={errors.email?.message}
        >
          <Input
            id="moderator-email"
            type="email"
            placeholder="moderator@example.com"
            autoComplete="off"
            disabled={Boolean(initial)}
            aria-invalid={errors.email ? true : undefined}
            {...register("email")}
          />
        </Field>

        <Field
          label="Phone (optional)"
          htmlFor="moderator-phone"
          hint={initial ? "Leave blank to clear the number." : undefined}
          error={errors.phone?.message}
        >
          <Input
            id="moderator-phone"
            type="tel"
            placeholder="01XXXXXXXXX"
            autoComplete="off"
            aria-invalid={errors.phone ? true : undefined}
            {...register("phone")}
          />
        </Field>

        <Field
          label={initial ? "New password (optional)" : "Password"}
          htmlFor="moderator-password"
          hint={
            initial
              ? "Leave blank to keep the current password."
              : "At least 8 characters with a letter and a number."
          }
          error={errors.password?.message}
        >
          <Input
            id="moderator-password"
            type="password"
            autoComplete="new-password"
            placeholder={initial ? "Unchanged" : "Set a password"}
            aria-invalid={errors.password ? true : undefined}
            {...register("password")}
          />
        </Field>

        {initial ? (
          <label className="flex items-center gap-2 text-sm md:col-span-2">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              {...register("isBlocked")}
            />
            <span>Account blocked (cannot sign in)</span>
          </label>
        ) : null}
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">
          Permissions{" "}
          <span className="font-normal text-muted-foreground">
            ({selected.length} selected)
          </span>
        </legend>
        {errors.permissions ? (
          <p role="alert" className="text-xs text-destructive">
            {errors.permissions.message}
          </p>
        ) : null}

        {catalog.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">
            No permission catalog found in the database. Run{" "}
            <code className="font-mono text-xs">npm run seed:admin</code> to
            sync it.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {catalog.map((group) => {
              const keys = group.permissions.map((permission) => permission.key);
              const count = keys.filter((key) => selected.includes(key)).length;

              return (
                <div key={group.module} className="rounded-lg border p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-sm font-medium capitalize">
                      {group.module.replace(/_/g, " ")}{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        ({count}/{keys.length})
                      </span>
                    </p>
                    <div className="flex gap-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => setModulePermissions(keys, true)}
                      >
                        All
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => setModulePermissions(keys, false)}
                      >
                        None
                      </Button>
                    </div>
                  </div>

                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {group.permissions.map((permission) => (
                      <label
                        key={permission.key}
                        className="flex cursor-pointer items-start gap-2 text-sm"
                        title={permission.description}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 accent-primary"
                          checked={selected.includes(permission.key)}
                          onChange={(event) =>
                            setPermission(permission.key, event.target.checked)
                          }
                        />
                        <span className="min-w-0">
                          <span className="block leading-tight capitalize">
                            {permission.action.replace(/_/g, " ")}
                          </span>
                          <span className="block break-all text-[11px] leading-tight text-muted-foreground">
                            {permission.key}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </fieldset>

      <div className="flex items-center gap-2">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <Save className="size-4" data-slot="icon" />
          )}
          {isSubmitting
            ? "Saving…"
            : initial
              ? "Save changes"
              : "Create moderator"}
        </Button>
      </div>
    </form>
  );
}
