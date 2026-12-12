"use client";

import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  KeyRound,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Save,
  Trash2,
  User,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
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
import { Badge } from "@/components/ui/badge";
import { api, getApiErrorMessage, getApiFieldErrors, unwrap } from "@/lib/utils/api-client";
import { passwordSchema } from "@/lib/validations/auth.schema";
import { addressSchema } from "@/lib/validations/account.schema";
import type { ApiSuccessResponse } from "@/types/api";
import type { AddressDTO, ProfileDTO } from "@/services/account.service";

/** What every address mutation answers with: the fresh full list. */
type AddressListEnvelope = ApiSuccessResponse<{ addresses: AddressDTO[] }>;
type AddressListResponse = { data: AddressListEnvelope };

/**
 * Customer self-service panels (Phase 12) — profile, password and the
 * delivery address book.
 *
 * Every mutation is confirmed by the server first (never optimistic):
 * the API answers with the fresh state (profile doc, `{ addresses }`
 * list) and only then does the view update, mirroring `WishlistView`.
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

const passwordFormSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password"),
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

type AddressFormValues = z.input<typeof addressSchema>;
type AddressFormOutput = z.output<typeof addressSchema>;

interface AccountViewProps {
  profile: ProfileDTO;
  addresses: AddressDTO[];
}

export function AccountView({ profile, addresses }: AccountViewProps) {
  return (
    <div className="space-y-6">
      <ProfileCard initial={profile} />
      <PasswordCard />
      <AddressCard initial={addresses} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Profile                                                             */
/* ------------------------------------------------------------------ */

function ProfileCard({ initial }: { initial: ProfileDTO }) {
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
      // Re-reads the server component so the page shows the new name.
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
        <CardDescription>
          Your name and contact number. The email is your sign-in identity
          and cannot be changed here.
        </CardDescription>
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
              <Label htmlFor="profile-name">Full name</Label>
              <Input
                id="profile-name"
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
              <Label htmlFor="profile-phone">Phone (optional)</Label>
              <Input
                id="profile-phone"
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
              <Label htmlFor="profile-email">Email</Label>
              <Input
                id="profile-email"
                value={initial.email}
                readOnly
                disabled
                className="text-muted-foreground"
              />
              <p className="text-xs text-muted-foreground">
                Contact support to change your email.
              </p>
            </div>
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

/* ------------------------------------------------------------------ */
/* Password                                                            */
/* ------------------------------------------------------------------ */

function PasswordCard() {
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
        <CardDescription>
          Change your sign-in password. You will need your current one, and
          the new password must differ from it.
        </CardDescription>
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
              <Label htmlFor="current-password">Current password</Label>
              <Input
                id="current-password"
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
              <Label htmlFor="new-password">New password</Label>
              <Input
                id="new-password"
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
              <Label htmlFor="confirm-password">Confirm new password</Label>
              <Input
                id="confirm-password"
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

/* ------------------------------------------------------------------ */
/* Address book                                                        */
/* ------------------------------------------------------------------ */

function AddressCard({ initial }: { initial: AddressDTO[] }) {
  const [addresses, setAddresses] = useState<AddressDTO[]>(initial);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AddressDTO | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  /** Runs a mutation; the API answers with the fresh address list. */
  async function mutate(
    run: () => Promise<AddressListResponse>,
    done: string,
  ): Promise<void> {
    setError(null);
    setNotice(null);
    try {
      const response = await run();
      setAddresses(unwrap(response).addresses);
      setNotice(done);
    } catch (caught) {
      setError(getApiErrorMessage(caught));
    }
  }

  function setDefault(address: AddressDTO) {
    return mutate(
      () =>
        api.patch<AddressListEnvelope>(`/account/addresses/${address.id}`, {
          isDefault: true,
        }),
      "Default address updated.",
    );
  }

  function remove(address: AddressDTO): Promise<void> {
    // Always a promise: the caller chains `.finally` on the result.
    if (!window.confirm("Remove this saved address?")) return Promise.resolve();
    return mutate(
      () => api.delete<AddressListEnvelope>(`/account/addresses/${address.id}`),
      "Address removed.",
    );
  }

  function saved(response: AddressListResponse) {
    setAddresses(unwrap(response).addresses);
    setShowForm(false);
    setEditing(null);
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <MapPin className="size-4" aria-hidden="true" />
              Delivery addresses
            </CardTitle>
            <CardDescription>
              Save up to 10 addresses and pick one with a tap at checkout.
            </CardDescription>
          </div>
          {!showForm ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setEditing(null);
                setShowForm(true);
              }}
            >
              <Plus className="size-4" data-slot="icon" />
              Add address
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {error}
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

        {showForm ? (
          <AddressForm
            initial={editing}
            onSaved={saved}
            onCancel={() => {
              setShowForm(false);
              setEditing(null);
            }}
          />
        ) : null}

        {addresses.length === 0 && !showForm ? (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center">
            <p className="text-sm font-medium">No saved addresses yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Add one now and checkout becomes a single tap.
            </p>
          </div>
        ) : null}

        {addresses.length > 0 ? (
          <ul className="divide-y">
            {addresses.map((address) => (
              <li
                key={address.id}
                className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {address.fullName}
                    <span className="font-normal text-muted-foreground">
                      · {address.phone}
                    </span>
                    {address.isDefault ? (
                      <Badge variant="default">Default</Badge>
                    ) : null}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {address.addressLine1}
                    {address.addressLine2 ? `, ${address.addressLine2}` : ""},{" "}
                    {address.area ? `${address.area}, ` : ""}
                    {address.city} — {address.district}
                    {address.postalCode ? ` ${address.postalCode}` : ""},{" "}
                    {address.country}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {!address.isDefault ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={pendingId === address.id}
                      onClick={() => {
                        setPendingId(address.id);
                        setDefault(address).finally(() => setPendingId(null));
                      }}
                    >
                      Set default
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditing(address);
                      setShowForm(true);
                    }}
                  >
                    <Pencil className="size-4" data-slot="icon" />
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    disabled={pendingId === address.id}
                    onClick={() => {
                      setPendingId(address.id);
                      remove(address).finally(() => setPendingId(null));
                    }}
                  >
                    {pendingId === address.id ? (
                      <Loader2 className="size-4 animate-spin" data-slot="icon" />
                    ) : (
                      <Trash2 className="size-4" data-slot="icon" />
                    )}
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

function AddressForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial: AddressDTO | null;
  onSaved: (response: AddressListResponse) => void;
  onCancel: () => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<AddressFormValues, unknown, AddressFormOutput>({
    resolver: zodResolver(addressSchema),
    defaultValues: {
      fullName: initial?.fullName ?? "",
      phone: initial?.phone ?? "",
      addressLine1: initial?.addressLine1 ?? "",
      addressLine2: initial?.addressLine2 ?? "",
      city: initial?.city ?? "",
      district: initial?.district ?? "",
      area: initial?.area ?? "",
      postalCode: initial?.postalCode ?? "",
      country: initial?.country ?? "Bangladesh",
      isDefault: initial?.isDefault ?? false,
    },
  });

  function applyServerErrors(error: unknown) {
    const fieldErrors = getApiFieldErrors(error);
    for (const [path, message] of Object.entries(fieldErrors)) {
      setError(path as keyof AddressFormValues, { type: "server", message });
    }
    if (Object.keys(fieldErrors).length === 0) {
      setFormError(getApiErrorMessage(error));
    }
  }

  async function onSubmit(values: AddressFormOutput) {
    setFormError(null);
    try {
      const payload = addressSchema.parse(values);
      const response = initial
        ? await api.patch<AddressListEnvelope>(`/account/addresses/${initial.id}`, payload)
        : await api.post<AddressListEnvelope>("/account/addresses", payload);
      onSaved(response);
    } catch (error) {
      applyServerErrors(error);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4 rounded-lg border p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">
          {initial ? "Edit address" : "New address"}
        </h3>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          <X className="size-4" data-slot="icon" />
          Cancel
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

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="addr-name">Full name</Label>
          <Input
            id="addr-name"
            autoComplete="name"
            aria-invalid={errors.fullName ? true : undefined}
            {...register("fullName")}
          />
          {errors.fullName ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.fullName.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="addr-phone">Phone</Label>
          <Input
            id="addr-phone"
            type="tel"
            autoComplete="tel"
            aria-invalid={errors.phone ? true : undefined}
            {...register("phone")}
          />
          {errors.phone ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.phone.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="addr-line1">Street address</Label>
          <Input
            id="addr-line1"
            autoComplete="address-line1"
            placeholder="House 12, Road 5, Green Road"
            aria-invalid={errors.addressLine1 ? true : undefined}
            {...register("addressLine1")}
          />
          {errors.addressLine1 ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.addressLine1.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="addr-line2">Apartment, suite, etc. (optional)</Label>
          <Input
            id="addr-line2"
            autoComplete="address-line2"
            {...register("addressLine2")}
          />
          {errors.addressLine2 ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.addressLine2.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="addr-city">City</Label>
          <Input
            id="addr-city"
            autoComplete="address-level2"
            placeholder="Dhaka"
            aria-invalid={errors.city ? true : undefined}
            {...register("city")}
          />
          {errors.city ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.city.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="addr-district">District</Label>
          <Input
            id="addr-district"
            autoComplete="address-level1"
            placeholder="Dhaka"
            aria-invalid={errors.district ? true : undefined}
            {...register("district")}
          />
          {errors.district ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.district.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="addr-area">Thana / area (optional)</Label>
          <Input
            id="addr-area"
            placeholder="Dhanmondi"
            {...register("area")}
          />
          {errors.area ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.area.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="addr-postal">Postal code (optional)</Label>
          <Input
            id="addr-postal"
            autoComplete="postal-code"
            placeholder="1207"
            {...register("postalCode")}
          />
          {errors.postalCode ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.postalCode.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="addr-country">Country</Label>
          <Input
            id="addr-country"
            autoComplete="country-name"
            aria-invalid={errors.country ? true : undefined}
            {...register("country")}
          />
          {errors.country ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.country.message}
            </p>
          ) : null}
        </div>

        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            {...register("isDefault")}
          />
          Use as my default checkout address
        </label>
      </div>

      <div className="flex items-center gap-2 border-t pt-4">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <Save className="size-4" data-slot="icon" />
          )}
          {initial ? "Save changes" : "Save address"}
        </Button>
      </div>
    </form>
  );
}
