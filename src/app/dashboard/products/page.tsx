import { Package, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { DeleteAction } from "@/components/dashboard/delete-action";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { PRODUCT_STATUSES, type ProductStatus } from "@/config/constants";
import { checkModuleAccess } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import { formatPrice } from "@/lib/utils/format";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseAdminProductQuery } from "@/lib/validations/admin.schema";
import {
  listProductsAdmin,
  loadProductFormOptions,
} from "@/services/product-admin.service";

export const metadata = { title: "Products" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const STATUS_VARIANT: Record<ProductStatus, "default" | "secondary" | "outline"> = {
  published: "default",
  draft: "secondary",
  archived: "outline",
};

/**
 * `/dashboard/products` — the staff table across every product status.
 *
 * Awaiting `searchParams` defers the page to request time (Cache
 * Components), so no database work happens during `next build`. Bad query
 * params fall back to their defaults instead of erroring, because the URL
 * is user-editable.
 */
export default function ProductsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading products…</p>}>
      <ProductList searchParams={searchParams} />
    </Suspense>
  );
}

async function ProductList({ searchParams }: PageProps) {
  const access = await checkModuleAccess("products", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="products" action="view" />;
  }

  const { actor } = access;
  const canCreate = hasPermission(actor.role, actor.permissions, "products", "create");
  const canUpdate = hasPermission(actor.role, actor.permissions, "products", "update");
  const canDelete = hasPermission(actor.role, actor.permissions, "products", "delete");

  const query = parseAdminProductQuery(flattenSearchParams(await searchParams));

  const [listing, options] = await Promise.all([
    listProductsAdmin(query),
    loadProductFormOptions(),
  ]);

  const filterParams: Record<string, string | undefined> = {
    q: query.q,
    status: query.status === "all" ? undefined : query.status,
    category: query.category,
    brand: query.brand,
    sort: query.sort === "updated" ? undefined : query.sort,
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Products</h1>
          <p className="text-sm text-muted-foreground">
            {listing.meta.total} product{listing.meta.total === 1 ? "" : "s"} in the
            catalogue, including drafts and archived items.
          </p>
        </div>
        {canCreate ? (
          <Button asChild>
            <Link href="/dashboard/products/new">
              <Plus className="size-4" data-slot="icon" />
              New product
            </Link>
          </Button>
        ) : null}
      </header>

      <form
        method="get"
        className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-5"
      >
        <Input
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Search name, slug or SKU"
          aria-label="Search products"
        />
        <NativeSelect name="status" defaultValue={query.status} aria-label="Status">
          <option value="all">All statuses</option>
          {PRODUCT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {status[0].toUpperCase() + status.slice(1)}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect name="category" defaultValue={query.category ?? ""} aria-label="Category">
          <option value="">All categories</option>
          {options.categories.map((option) => (
            <option key={option.id} value={option.slug}>
              {option.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect name="brand" defaultValue={query.brand ?? ""} aria-label="Brand">
          <option value="">All brands</option>
          {options.brands.map((option) => (
            <option key={option.id} value={option.slug}>
              {option.name}
            </option>
          ))}
        </NativeSelect>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" className="flex-1">
            Apply
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/products">Reset</Link>
          </Button>
        </div>
      </form>

      {listing.items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No products match this view</p>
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
                    <th className="px-4 py-2.5 font-medium">Product</th>
                    <th className="px-4 py-2.5 font-medium">Category</th>
                    <th className="px-4 py-2.5 font-medium">Brand</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Price</th>
                    <th className="px-4 py-2.5 text-right font-medium">Stock</th>
                    <th className="px-4 py-2.5 font-medium">Updated</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listing.items.map((item) => (
                    <tr key={item.id} className="border-b last:border-0 hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="size-10 shrink-0 overflow-hidden rounded-md bg-muted">
                            {item.image ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={item.image.url}
                                alt=""
                                className="size-full object-cover"
                              />
                            ) : (
                              <span className="flex size-full items-center justify-center text-muted-foreground">
                                <Package className="size-4" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-medium">{item.name}</p>
                            <p className="truncate text-xs text-muted-foreground">
                              {item.slug}
                              {item.sku ? ` · ${item.sku}` : ""}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {item.category?.name ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {item.brand?.name ?? "—"}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant={STATUS_VARIANT[item.status]}>
                            {item.status}
                          </Badge>
                          {item.approval.status !== "approved" ? (
                            <Badge
                              variant={
                                item.approval.status === "rejected"
                                  ? "destructive"
                                  : "outline"
                              }
                            >
                              {item.approval.status === "rejected"
                                ? "Rejected"
                                : "Awaiting approval"}
                            </Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatPrice(item.price)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right tabular-nums ${
                          item.stock === 0 ? "font-medium text-destructive" : ""
                        }`}
                      >
                        {item.stock === 0 ? "Out of stock" : item.stock}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(item.updatedAt).toLocaleDateString("en-GB")}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {canUpdate ? (
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/dashboard/products/${item.id}`}>Edit</Link>
                            </Button>
                          ) : null}
                          {canDelete ? (
                            <DeleteAction
                              path={`/admin/products/${item.id}`}
                              confirmMessage={`Delete "${item.name}"? Its images are removed too. This cannot be undone.`}
                            />
                          ) : null}
                          {!canUpdate && !canDelete ? (
                            <span className="text-xs text-muted-foreground">View only</span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <ListPagination meta={listing.meta} basePath="/dashboard/products" params={filterParams} />
    </div>
  );
}
