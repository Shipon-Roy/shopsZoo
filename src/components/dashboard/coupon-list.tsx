import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { CouponForm } from "@/components/dashboard/coupon-form";
import { DeleteAction } from "@/components/dashboard/delete-action";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { checkModuleAccess } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import { flattenSearchParams } from "@/lib/utils/query";
import { formatPrice } from "@/lib/utils/format";
import { objectIdSchema } from "@/lib/validations/common";
import { parseCouponsQuery } from "@/lib/validations/coupon.schema";
import {
  getCouponAdmin,
  listCouponsAdmin,
  type CouponStatus,
} from "@/services/coupons.service";

const LIST_PATH = "/dashboard/coupons";

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "expired", label: "Expired" },
] as const;

const STATUS_BADGE: Record<CouponStatus, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  active: { label: "active", variant: "default" },
  scheduled: { label: "scheduled", variant: "outline" },
  expired: { label: "expired", variant: "secondary" },
  inactive: { label: "inactive", variant: "secondary" },
  exhausted: { label: "exhausted", variant: "destructive" },
};

function formatDate(value?: Date): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-GB");
}

function formatWindow(startsAt?: Date, expiresAt?: Date): string {
  if (!startsAt && !expiresAt) return "Always";
  return `${formatDate(startsAt)} → ${formatDate(expiresAt)}`;
}

interface CouponListProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * Server component behind `/dashboard/coupons`.
 *
 * Same shape as `TaxonomyList`: permission-gated header, `?new` /
 * `?edit=` form panel, filters over `?q=&status=&page=` and a
 * permission-aware action column — the sidebar's Coupons link lands
 * here instead of a 404.
 */
export async function CouponList({ searchParams }: CouponListProps) {
  const access = await checkModuleAccess("coupons", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="coupons" action="view" />;
  }

  const { actor } = access;
  const canCreate = hasPermission(actor.role, actor.permissions, "coupons", "create");
  const canUpdate = hasPermission(actor.role, actor.permissions, "coupons", "update");
  const canDelete = hasPermission(actor.role, actor.permissions, "coupons", "delete");

  const raw = flattenSearchParams(await searchParams);
  const query = parseCouponsQuery(raw);

  const editId = raw.edit;
  if (editId !== undefined && !objectIdSchema.safeParse(editId).success) notFound();

  const [listing, editing] = await Promise.all([
    listCouponsAdmin(query),
    editId ? getCouponAdmin(editId) : Promise.resolve(null),
  ]);
  if (editId && !editing) notFound();

  const filterParams: Record<string, string | undefined> = {
    q: query.q,
    status: query.status === "all" ? undefined : query.status,
  };

  const showForm = raw.new !== undefined || editing !== null;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Coupons</h1>
          <p className="text-sm text-muted-foreground">
            {listing.meta.total} coupon{listing.meta.total === 1 ? "" : "s"} in the system.
          </p>
        </div>
        {canCreate ? (
          <Button asChild variant={showForm ? "outline" : "default"}>
            <Link href={showForm ? LIST_PATH : `${LIST_PATH}?new=1`}>
              <Plus className="size-4" data-slot="icon" />
              New coupon
            </Link>
          </Button>
        ) : null}
      </header>

      <form
        method="get"
        className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Input
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Search code or description"
          aria-label="Search"
          className="lg:col-span-2"
        />
        <NativeSelect name="status" defaultValue={query.status} aria-label="Status">
          {STATUS_FILTERS.map((filter) => (
            <option key={filter.value} value={filter.value}>
              {filter.label}
            </option>
          ))}
        </NativeSelect>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" className="flex-1">
            Apply
          </Button>
          <Button asChild variant="outline">
            <Link href={LIST_PATH}>Reset</Link>
          </Button>
        </div>
      </form>

      {showForm ? (
        <Card>
          <CardContent className="pt-6">
            <CouponForm initial={editing ?? undefined} />
          </CardContent>
        </Card>
      ) : null}

      {listing.items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No coupons found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Adjust the filters above, or create the first one.
          </p>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Code</th>
                    <th className="px-4 py-2.5 font-medium">Discount</th>
                    <th className="px-4 py-2.5 text-right font-medium">Min. order</th>
                    <th className="px-4 py-2.5 text-right font-medium">Usage</th>
                    <th className="px-4 py-2.5 text-right font-medium">Per customer</th>
                    <th className="px-4 py-2.5 font-medium">Window</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listing.items.map((row) => {
                    const badge = STATUS_BADGE[row.status];
                    return (
                      <tr key={row.id} className="border-b last:border-0 hover:bg-muted/40">
                        <td className="px-4 py-3">
                          <p className="font-medium tracking-wide">{row.code}</p>
                          {row.description ? (
                            <p className="max-w-56 truncate text-xs text-muted-foreground">
                              {row.description}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3">
                          {row.discountType === "percentage"
                            ? `${row.discountValue}%`
                            : formatPrice(row.discountValue)}
                          {row.discountType === "percentage" && row.maxDiscount ? (
                            <span className="ml-1 text-xs text-muted-foreground">
                              (cap {formatPrice(row.maxDiscount)})
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                          {row.minOrderAmount > 0 ? formatPrice(row.minOrderAmount) : "—"}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {row.usedCount}
                          <span className="text-muted-foreground">
                            {" / "}
                            {row.usageLimit ?? "∞"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                          {row.perCustomerLimit}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {formatWindow(row.startsAt, row.expiresAt)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            {canUpdate ? (
                              <Button asChild variant="ghost" size="sm">
                                <Link href={`${LIST_PATH}?edit=${row.id}`}>Edit</Link>
                              </Button>
                            ) : null}
                            {canDelete ? (
                              <DeleteAction
                                path={`/admin/coupons/${row.id}`}
                                confirmMessage={`Delete coupon "${row.code}"?`}
                              />
                            ) : null}
                            {!canUpdate && !canDelete ? (
                              <span className="text-xs text-muted-foreground">View only</span>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <ListPagination meta={listing.meta} basePath={LIST_PATH} params={filterParams} />
    </div>
  );
}
