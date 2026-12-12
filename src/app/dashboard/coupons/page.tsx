import { Suspense } from "react";

import { CouponList } from "@/components/dashboard/coupon-list";

export const metadata = { title: "Coupons" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** `/dashboard/coupons` — create, edit and disable discount coupons. */
export default function CouponsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading coupons…</p>}>
      <CouponList searchParams={searchParams} />
    </Suspense>
  );
}
