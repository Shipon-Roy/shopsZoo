import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import {
  InventoryAdjust,
  type AdjustProductOption,
} from "@/components/dashboard/inventory-adjust";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { checkModuleAccess } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import { flattenSearchParams } from "@/lib/utils/query";
import {
  MOVEMENT_TYPES,
  parseInventoryQuery,
} from "@/lib/validations/inventory.schema";
import { Product } from "@/models/Product";
import { listMovements, type InventoryMovementView } from "@/services/inventory.service";

export const metadata = { title: "Inventory" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const TYPE_LABEL: Record<InventoryMovementView["type"], string> = {
  sale: "Sale",
  restock: "Restock",
  adjustment: "Adjustment",
};

const TYPE_TONE: Record<InventoryMovementView["type"], string> = {
  sale: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  restock: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  adjustment: "bg-violet-500/15 text-violet-700 dark:text-violet-400",
};

/**
 * `/dashboard/inventory` — the movements ledger (Phase 14 — §8).
 *
 * Readable by anyone holding `products:view`; the adjust form renders
 * only with `products:update` (and the API enforces it regardless).
 * Query params parse leniently — a hand-edited URL falls back to
 * defaults instead of erroring.
 */
export default function InventoryPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading inventory…</p>}>
      <InventoryList searchParams={searchParams} />
    </Suspense>
  );
}

/** Every product's sellable pools, for the filter and the adjust form. */
async function loadProductOptions(): Promise<AdjustProductOption[]> {
  const docs = await Product.find({})
    .select("name stock variants")
    .sort({ name: 1 })
    .limit(200)
    .lean();

  return docs.map((doc) => ({
    id: doc._id.toString(),
    name: doc.name,
    stock: doc.stock,
    // All options — a paused one still holds units that may need fixing.
    variants: (doc.variants ?? []).map((variant) => ({
      id: variant._id.toString(),
      label: variant.label,
      stock: variant.stock,
    })),
  }));
}

async function InventoryList({ searchParams }: PageProps) {
  const access = await checkModuleAccess("products", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="products" action="view" />;
  }

  const canAdjust = hasPermission(
    access.actor.role,
    access.actor.permissions,
    "products",
    "update",
  );

  const query = parseInventoryQuery(flattenSearchParams(await searchParams));
  const [listing, products] = await Promise.all([
    listMovements(query),
    loadProductOptions(),
  ]);
  const { items, meta } = listing;

  const filterParams: Record<string, string | undefined> = {
    product: query.product,
    type: query.type,
    from: query.from,
    to: query.to,
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Inventory</h1>
        <p className="text-sm text-muted-foreground">
          {meta.total} movement{meta.total === 1 ? "" : "s"} — an append-only ledger of
          every stock change (sales, restocks and manual corrections).
        </p>
      </header>

      {canAdjust ? <InventoryAdjust products={products} /> : null}

      <form
        method="get"
        className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-5"
      >
        <NativeSelect
          name="product"
          defaultValue={query.product ?? ""}
          aria-label="Product"
          className="lg:col-span-2"
        >
          <option value="">All products</option>
          {products.map((product) => (
            <option key={product.id} value={product.id}>
              {product.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect name="type" defaultValue={query.type ?? ""} aria-label="Movement type">
          <option value="">All types</option>
          {MOVEMENT_TYPES.map((type) => (
            <option key={type} value={type}>
              {TYPE_LABEL[type]}
            </option>
          ))}
        </NativeSelect>
        <div className="flex gap-2">
          <Input
            type="date"
            name="from"
            defaultValue={query.from ?? ""}
            aria-label="From date"
          />
          <Input type="date" name="to" defaultValue={query.to ?? ""} aria-label="To date" />
        </div>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" className="flex-1 sm:flex-none">
            Apply
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/inventory">Reset</Link>
          </Button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No movements match this view</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Sales, cancellations, returns and corrections land here as they happen.
          </p>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">When</th>
                    <th className="px-4 py-2.5 font-medium">Product</th>
                    <th className="px-4 py-2.5 font-medium">Change</th>
                    <th className="px-4 py-2.5 font-medium text-right">Pool after</th>
                    <th className="px-4 py-2.5 font-medium">Reason</th>
                    <th className="px-4 py-2.5 font-medium">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr
                      key={item.id}
                      className="border-b last:border-0 align-top hover:bg-muted/40"
                    >
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {new Date(item.createdAt).toLocaleString("en-GB")}
                      </td>
                      <td className="px-4 py-3">
                        <p className="min-w-40 truncate font-medium">
                          {item.product.name}
                        </p>
                        {item.variantLabel ? (
                          <p className="text-xs text-muted-foreground">
                            option: {item.variantLabel}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={TYPE_TONE[item.type]}>
                          {TYPE_LABEL[item.type]}
                        </Badge>{" "}
                        <span
                          className={`font-medium tabular-nums ${
                            item.delta > 0
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-destructive"
                          }`}
                        >
                          {item.delta > 0 ? `+${item.delta}` : item.delta}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums">
                        {item.stockAfter}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {item.reason ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {item.orderNumber ? (
                          <Link
                            href={`/dashboard/orders?${new URLSearchParams({ q: item.orderNumber })}`}
                            className="font-mono underline-offset-4 hover:underline"
                          >
                            {item.orderNumber}
                          </Link>
                        ) : item.actor ? (
                          item.actor.name
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <ListPagination
        meta={meta}
        basePath="/dashboard/inventory"
        params={filterParams}
      />
    </div>
  );
}
