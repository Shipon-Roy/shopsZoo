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
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { isHttpUrl } from "@/lib/utils/url";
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
  shippingFee: z
    .number({ error: "Delivery fee is required" })
    .min(0, "Delivery fee cannot be negative")
    .max(100000, "Delivery fee is too high"),
  freeShippingThreshold: z
    .number({ error: "Free-shipping threshold is required" })
    .min(0, "Threshold cannot be negative")
    .max(1000000, "Threshold is too high"),
  orderPrefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{2,6}$/, "Order prefix must be 2–6 letters or numbers")
    .transform((value) => value.toUpperCase()),
  ordersPaused: z.enum(["open", "paused"]),
  ordersPausedMessage: z.string().trim().max(200, "Pause message is too long"),
  facebookUrl: z
    .string()
    .trim()
    .max(300, "URL is too long")
    .refine((value) => value === "" || isHttpUrl(value), "Enter a valid http(s) URL"),
  instagramUrl: z
    .string()
    .trim()
    .max(300, "URL is too long")
    .refine((value) => value === "" || isHttpUrl(value), "Enter a valid http(s) URL"),
  twitterUrl: z
    .string()
    .trim()
    .max(300, "URL is too long")
    .refine((value) => value === "" || isHttpUrl(value), "Enter a valid http(s) URL"),
  youtubeUrl: z
    .string()
    .trim()
    .max(300, "URL is too long")
    .refine((value) => value === "" || isHttpUrl(value), "Enter a valid http(s) URL"),
});

type SettingsFormValues = z.input<typeof settingsFormSchema>;
type SettingsFormOutput = z.output<typeof settingsFormSchema>;

function toNumber(value: unknown): number {
  if (typeof value === "string" && value.trim() === "") return Number.NaN;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

interface SettingsFormProps {
  initial: {
    storeName: string;
    tagline: string;
    supportEmail: string;
    supportPhone: string;
    address: string;
    announcement: string;
    shippingFee: number;
    freeShippingThreshold: number;
    orderPrefix: string;
    ordersPaused: boolean;
    ordersPausedMessage: string;
    facebookUrl: string;
    instagramUrl: string;
    twitterUrl: string;
    youtubeUrl: string;
  };
  /** False for staff holding `settings:view` without `settings:update`. */
  canUpdate: boolean;
}

/**
 * Store settings editor. Every field is real: `storeName` brands the
 * storefront header/footer, `announcement` renders above the header,
 * `tagline` and the contact fields render in the footer, the shipping
 * rule prices the cart/checkout/orders, `orderPrefix` numbers new orders,
 * `ordersPaused` blocks placement (with an optional custom message shown
 * in the cart/checkout) and the social URLs add footer links.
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
    defaultValues: {
      ...initial,
      ordersPaused: initial.ordersPaused ? "paused" : "open",
    },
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
      const payload = updateSettingsSchema.parse({
        ...values,
        ordersPaused: values.ordersPaused === "paused",
      });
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
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-6">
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

      <section className="space-y-4" aria-labelledby="settings-storefront-heading">
        <div>
          <h2 id="settings-storefront-heading" className="text-sm font-semibold">
            Storefront details
          </h2>
          <p className="text-xs text-muted-foreground">
            Brand name, announcement and contact details shown across the storefront.
          </p>
        </div>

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
      </section>

      <section
        className="space-y-4 border-t pt-5"
        aria-labelledby="settings-checkout-heading"
      >
        <div>
          <h2 id="settings-checkout-heading" className="text-sm font-semibold">
            Checkout &amp; orders
          </h2>
          <p className="text-xs text-muted-foreground">
            The delivery rule is applied by the server to the cart, checkout preview
            and every newly placed order. Changes never alter orders already placed.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <Field
            label="Delivery fee (৳)"
            htmlFor="shippingFee"
            hint="Flat charge per order. 0 = free delivery."
            error={errors.shippingFee?.message}
          >
            <Input
              id="shippingFee"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              disabled={!canUpdate}
              aria-invalid={errors.shippingFee ? true : undefined}
              {...register("shippingFee", { setValueAs: toNumber })}
            />
          </Field>

          <Field
            label="Free delivery from (৳)"
            htmlFor="freeShippingThreshold"
            hint="Subtotal at or above which delivery is free. 0 = always free."
            error={errors.freeShippingThreshold?.message}
          >
            <Input
              id="freeShippingThreshold"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              disabled={!canUpdate}
              aria-invalid={errors.freeShippingThreshold ? true : undefined}
              {...register("freeShippingThreshold", { setValueAs: toNumber })}
            />
          </Field>

          <Field
            label="Order prefix"
            htmlFor="orderPrefix"
            hint="Starts every new order number, e.g. SZ-000001."
            error={errors.orderPrefix?.message}
          >
            <Input
              id="orderPrefix"
              maxLength={6}
              disabled={!canUpdate}
              placeholder="SZ"
              autoCapitalize="characters"
              className="uppercase"
              aria-invalid={errors.orderPrefix ? true : undefined}
              {...register("orderPrefix")}
            />
          </Field>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <Field
            label="Ordering status"
            htmlFor="ordersPaused"
            hint="Paused blocks new orders immediately; existing orders are unaffected."
            error={errors.ordersPaused?.message}
          >
            <NativeSelect
              id="ordersPaused"
              disabled={!canUpdate}
              aria-invalid={errors.ordersPaused ? true : undefined}
              {...register("ordersPaused")}
            >
              <option value="open">Open — accepting orders</option>
              <option value="paused">Paused — blocking new orders</option>
            </NativeSelect>
          </Field>

          <Field
            label="Pause message"
            htmlFor="ordersPausedMessage"
            hint="Shown in the cart and checkout while paused. Leave blank for the default message."
            error={errors.ordersPausedMessage?.message}
            className="md:col-span-2"
          >
            <Input
              id="ordersPausedMessage"
              maxLength={200}
              disabled={!canUpdate}
              placeholder="We are not accepting new orders right now. Please check back soon."
              aria-invalid={errors.ordersPausedMessage ? true : undefined}
              {...register("ordersPausedMessage")}
            />
          </Field>
        </div>
      </section>

      <section
        className="space-y-4 border-t pt-5"
        aria-labelledby="settings-social-heading"
      >
        <div>
          <h2 id="settings-social-heading" className="text-sm font-semibold">
            Social links
          </h2>
          <p className="text-xs text-muted-foreground">
            Optional full URLs (http/https) shown as links in the storefront footer.
            Leave blank to hide.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Field
            label="Facebook URL"
            htmlFor="facebookUrl"
            error={errors.facebookUrl?.message}
          >
            <Input
              id="facebookUrl"
              type="url"
              inputMode="url"
              disabled={!canUpdate}
              placeholder="https://facebook.com/yourstore"
              aria-invalid={errors.facebookUrl ? true : undefined}
              {...register("facebookUrl")}
            />
          </Field>

          <Field
            label="Instagram URL"
            htmlFor="instagramUrl"
            error={errors.instagramUrl?.message}
          >
            <Input
              id="instagramUrl"
              type="url"
              inputMode="url"
              disabled={!canUpdate}
              placeholder="https://instagram.com/yourstore"
              aria-invalid={errors.instagramUrl ? true : undefined}
              {...register("instagramUrl")}
            />
          </Field>

          <Field
            label="X (Twitter) URL"
            htmlFor="twitterUrl"
            error={errors.twitterUrl?.message}
          >
            <Input
              id="twitterUrl"
              type="url"
              inputMode="url"
              disabled={!canUpdate}
              placeholder="https://x.com/yourstore"
              aria-invalid={errors.twitterUrl ? true : undefined}
              {...register("twitterUrl")}
            />
          </Field>

          <Field
            label="YouTube URL"
            htmlFor="youtubeUrl"
            error={errors.youtubeUrl?.message}
          >
            <Input
              id="youtubeUrl"
              type="url"
              inputMode="url"
              disabled={!canUpdate}
              placeholder="https://youtube.com/@yourstore"
              aria-invalid={errors.youtubeUrl ? true : undefined}
              {...register("youtubeUrl")}
            />
          </Field>
        </div>
      </section>

      {canUpdate ? (
        <div className="flex items-center gap-2 border-t pt-4">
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
