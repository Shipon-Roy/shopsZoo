"use client";

import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { CircleCheck, Loader2, MapPin, ShieldCheck, Tag, X } from "lucide-react";
import Link from "next/link";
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
import { Textarea } from "@/components/ui/textarea";
import { api, getApiErrorMessage, unwrap } from "@/lib/utils/api-client";
import { formatPrice } from "@/lib/utils/format";
import { shippingAddressSchema } from "@/lib/validations/order.schema";
import type { AddressDTO } from "@/services/account.service";
import type { CartView } from "@/services/cart.service";
import type { OrderDetailView } from "@/services/orders.service";
import type { ApiSuccessResponse } from "@/types/api";

/** What `POST /api/coupons/validate` answers (Phase 11). */
interface CouponPreview {
  code: string;
  discountType: "fixed" | "percentage";
  discountValue: number;
  discountAmount: number;
  subtotal: number;
  shippingFee: number;
  total: number;
}

/**
 * Checkout form (cash on delivery only).
 *
 * The form collects the shipping address and an optional note — never
 * money: totals are rendered from the server-computed cart and the
 * server recomputes everything again inside `placeOrder()`. On success
 * we land on the order confirmation page (`/orders/SZ-…`).
 */

const checkoutFormSchema = shippingAddressSchema.extend({
  note: z.string().trim().max(500, "Note is too long").optional(),
});

type CheckoutFormValues = z.input<typeof checkoutFormSchema>;
type CheckoutFormOutput = z.output<typeof checkoutFormSchema>;

export function CheckoutForm({
  cart,
  customer,
}: {
  cart: CartView;
  customer: { name: string; email: string };
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);

  /**
   * Idempotency key (Phase 14, §18): one per mount, reused across
   * retries — a double-submit or a network blip re-POSTs the same key
   * and the server answers with the order the first attempt created
   * instead of decrementing stock twice. Dashes are stripped to fit the
   * `A-Za-z0-9_-` shape the schema allows.
   */
  const [idempotencyKey] = useState(() =>
    crypto.randomUUID().replace(/-/g, ""),
  );

  /* --- coupon (Phase 11) ------------------------------------------- */
  const [couponInput, setCouponInput] = useState("");
  const [applied, setApplied] = useState<CouponPreview | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [checkingCoupon, setCheckingCoupon] = useState(false);

  async function onApplyCoupon(event: React.FormEvent) {
    event.preventDefault();
    setCouponError(null);
    setCheckingCoupon(true);
    try {
      const response = await api.post<ApiSuccessResponse<CouponPreview>>(
        "/coupons/validate",
        { code: couponInput.trim() },
      );
      setApplied(unwrap(response));
    } catch (error) {
      setApplied(null);
      setCouponError(getApiErrorMessage(error));
    } finally {
      setCheckingCoupon(false);
    }
  }

  function clearCoupon() {
    setApplied(null);
    setCouponInput("");
    setCouponError(null);
  }

  /* --- saved addresses (Phase 12) ---------------------------------- */
  const [savedAddresses, setSavedAddresses] = useState<AddressDTO[]>([]);

  useEffect(() => {
    let alive = true;
    api
      .get<ApiSuccessResponse<AddressDTO[]>>("/account/addresses")
      .then((response) => {
        if (alive) setSavedAddresses(unwrap(response));
      })
      // No book (or a transient failure) simply means no chips — the
      // manual form below always works.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const {
    register,
    handleSubmit,
    setValue,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<CheckoutFormValues, unknown, CheckoutFormOutput>({
    resolver: zodResolver(checkoutFormSchema),
    defaultValues: {
      fullName: customer.name,
      phone: "",
      addressLine1: "",
      addressLine2: "",
      city: "",
      district: "",
      area: "",
      postalCode: "",
      country: "Bangladesh",
      note: "",
    },
  });

  /** Fills the form from a saved address (the server re-validates). */
  function fillAddress(address: AddressDTO) {
    setValue("fullName", address.fullName);
    setValue("phone", address.phone);
    setValue("addressLine1", address.addressLine1);
    setValue("addressLine2", address.addressLine2 ?? "");
    setValue("city", address.city);
    setValue("district", address.district);
    setValue("area", address.area ?? "");
    setValue("postalCode", address.postalCode ?? "");
    setValue("country", address.country);
    // A chip click is an explicit answer — stale errors from a previous
    // submit no longer apply.
    clearErrors();
  }

  const billable = cart.items.filter((item) => item.available);
  const canOrder = billable.length > 0;

  async function onSubmit(values: CheckoutFormOutput) {
    if (cart.orderingPaused) return;
    setFormError(null);

    try {
      const { note, ...address } = values;
      const response = await api.post<ApiSuccessResponse<OrderDetailView>>(
        "/orders",
        {
          shippingAddress: address,
          paymentMethod: "cod",
          idempotencyKey,
          ...(note ? { note } : {}),
          // The server re-validates the code and recomputes the amount —
          // this is a declared intent, not a number.
          ...(applied ? { couponCode: applied.code } : {}),
        },
      );
      const order = unwrap(response);
      router.push(`/orders/${order.orderNumber}`);
      router.refresh();
    } catch (error) {
      setFormError(getApiErrorMessage(error));
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-6 lg:grid-cols-3">
      {/* --- shipping form ------------------------------------------ */}
      <div className="space-y-6 lg:col-span-2">
        {formError ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {formError}
          </div>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Shipping address</CardTitle>
            <CardDescription>Where should we deliver this order?</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {savedAddresses.length > 0 ? (
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Saved addresses</Label>
                <div className="flex flex-wrap gap-2">
                  {savedAddresses.map((address) => (
                    <button
                      key={address.id}
                      type="button"
                      onClick={() => fillAddress(address)}
                      className="rounded-md border px-2.5 py-1.5 text-left text-xs hover:bg-muted/60"
                      title={`Use ${address.addressLine1}, ${address.city}`}
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        {address.city} · {address.district}
                        {address.isDefault ? (
                          <span className="text-muted-foreground">(default)</span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block max-w-56 truncate text-muted-foreground">
                        {address.addressLine1}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Tap one to fill the form, then adjust anything that differs.
                </p>
              </div>
            ) : null}

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="fullName">Full name</Label>
              <Input
                id="fullName"
                autoComplete="name"
                placeholder="Rahim Uddin"
                aria-invalid={!!errors.fullName}
                {...register("fullName")}
              />
              {errors.fullName ? (
                <p className="text-xs text-destructive">{errors.fullName.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="phone">Phone</Label>
              <Input
                id="phone"
                type="tel"
                autoComplete="tel"
                placeholder="01712-345678"
                aria-invalid={!!errors.phone}
                {...register("phone")}
              />
              {errors.phone ? (
                <p className="text-xs text-destructive">{errors.phone.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="city">City</Label>
              <Input
                id="city"
                autoComplete="address-level2"
                placeholder="Dhaka"
                aria-invalid={!!errors.city}
                {...register("city")}
              />
              {errors.city ? (
                <p className="text-xs text-destructive">{errors.city.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="district">District</Label>
              <Input
                id="district"
                autoComplete="address-level1"
                placeholder="Dhaka"
                aria-invalid={!!errors.district}
                {...register("district")}
              />
              {errors.district ? (
                <p className="text-xs text-destructive">{errors.district.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="area">Thana / area (optional)</Label>
              <Input
                id="area"
                placeholder="Dhanmondi"
                aria-invalid={!!errors.area}
                {...register("area")}
              />
              {errors.area ? (
                <p className="text-xs text-destructive">{errors.area.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="addressLine1">Street address</Label>
              <Input
                id="addressLine1"
                autoComplete="address-line1"
                placeholder="House 12, Road 5, Green Road"
                aria-invalid={!!errors.addressLine1}
                {...register("addressLine1")}
              />
              {errors.addressLine1 ? (
                <p className="text-xs text-destructive">{errors.addressLine1.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="addressLine2">Apartment, suite, etc. (optional)</Label>
              <Input
                id="addressLine2"
                autoComplete="address-line2"
                placeholder="Flat B, 3rd floor"
                {...register("addressLine2")}
              />
              {errors.addressLine2 ? (
                <p className="text-xs text-destructive">{errors.addressLine2.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="postalCode">Postal code (optional)</Label>
              <Input
                id="postalCode"
                autoComplete="postal-code"
                placeholder="1207"
                {...register("postalCode")}
              />
              {errors.postalCode ? (
                <p className="text-xs text-destructive">{errors.postalCode.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="country">Country</Label>
              <Input
                id="country"
                autoComplete="country-name"
                aria-invalid={!!errors.country}
                {...register("country")}
              />
              {errors.country ? (
                <p className="text-xs text-destructive">{errors.country.message}</p>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Payment</CardTitle>
            <CardDescription>How would you like to pay?</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-start gap-3 rounded-md border border-primary/40 bg-primary/5 p-3">
              <CircleCheck
                className="mt-0.5 size-5 shrink-0 text-primary"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-medium">Cash on Delivery</p>
                <p className="text-xs text-muted-foreground">
                  Pay in cash when your order arrives at your door.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="note">Order note (optional)</Label>
              <Textarea
                id="note"
                rows={3}
                placeholder="Delivery instructions, gate code, best time to call…"
                {...register("note")}
              />
              {errors.note ? (
                <p className="text-xs text-destructive">{errors.note.message}</p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* --- summary ------------------------------------------------- */}
      <aside className="h-fit space-y-4 rounded-lg border p-4 lg:sticky lg:top-24">
        <h2 className="text-base font-semibold">Your order</h2>

        {cart.orderingPaused ? (
          <p
            role="alert"
            className="rounded-md border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400"
          >
            {cart.orderingPausedMessage}
          </p>
        ) : null}

        <ul className="space-y-3">
          {billable.map((line) => (
            <li key={line.id} className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-medium">{line.name}</span>
                <span className="text-xs text-muted-foreground">Qty {line.qty}</span>
              </span>
              <span className="shrink-0 tabular-nums">{formatPrice(line.lineTotal)}</span>
            </li>
          ))}
        </ul>

        {cart.hasUnavailable ? (
          <p className="rounded-md border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
            Unavailable items are excluded from this order.
          </p>
        ) : null}

        {/* --- coupon -------------------------------------------- */}
        <div className="border-t pt-3">
          {applied ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <Tag
                  className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <span className="truncate font-medium tracking-wide">{applied.code}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  −{formatPrice(applied.discountAmount)}
                </span>
              </span>
              <button
                type="button"
                onClick={clearCoupon}
                aria-label="Remove coupon"
                className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <form onSubmit={onApplyCoupon} className="flex gap-2">
              <Input
                value={couponInput}
                onChange={(event) => {
                  setCouponInput(event.target.value);
                  setCouponError(null);
                }}
                placeholder="Coupon code"
                aria-label="Coupon code"
                autoCapitalize="characters"
                spellCheck={false}
                className="uppercase"
              />
              <Button
                type="submit"
                variant="secondary"
                disabled={checkingCoupon || couponInput.trim().length < 3}
              >
                {checkingCoupon ? (
                  <Loader2 className="size-4 animate-spin" data-slot="icon" />
                ) : (
                  "Apply"
                )}
              </Button>
            </form>
          )}
          {couponError ? (
            <p role="alert" className="mt-1.5 text-xs text-destructive">
              {couponError}
            </p>
          ) : null}
        </div>

        <dl className="space-y-2 border-t pt-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="tabular-nums">{formatPrice(cart.totals.subtotal)}</dd>
          </div>
          {applied ? (
            <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
              <dt>Discount ({applied.code})</dt>
              <dd className="tabular-nums">−{formatPrice(applied.discountAmount)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Shipping</dt>
            <dd className="tabular-nums">
              {cart.totals.shippingFee === 0 ? (
                <span className="text-emerald-700 dark:text-emerald-400">Free</span>
              ) : (
                formatPrice(cart.totals.shippingFee)
              )}
            </dd>
          </div>
          <div className="flex justify-between border-t pt-2 text-base font-semibold">
            <dt>Total</dt>
            <dd className="tabular-nums">
              {formatPrice(applied ? applied.total : cart.totals.total)}
            </dd>
          </div>
        </dl>

        {!canOrder ? (
          <p
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            None of the items in your cart are available — remove them from the
            cart first.
          </p>
        ) : null}

        <Button
          type="submit"
          size="lg"
          className="w-full"
          disabled={isSubmitting || !canOrder || cart.orderingPaused}
        >
          {isSubmitting ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : (
            <ShieldCheck className="size-4" data-slot="icon" />
          )}
          {isSubmitting ? "Placing order…" : "Place order"}
        </Button>

        <Button asChild type="button" variant="ghost" className="w-full">
          <Link href="/cart">Back to cart</Link>
        </Button>
      </aside>
    </form>
  );
}
