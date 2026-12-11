import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ApprovalControl } from "@/components/dashboard/approval-control";
import { DeleteAction } from "@/components/dashboard/delete-action";
import { ImageManager } from "@/components/dashboard/image-manager";
import { ProductForm } from "@/components/dashboard/product-form";
import { ProductStatusControl } from "@/components/dashboard/product-status-control";
import { VersionRestoreAction } from "@/components/dashboard/version-restore-action";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { checkModuleAccess } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import { formatPrice } from "@/lib/utils/format";
import { objectIdSchema } from "@/lib/validations/common";
import { parseProductVersionsQuery } from "@/lib/validations/product-version.schema";
import {
  getProductAdmin,
  loadProductFormOptions,
} from "@/services/product-admin.service";
import { listProductVersions, type VersionChangeType } from "@/services/product-versions.service";

export const metadata = { title: "Edit product" };

/** Versions shown per page on the history card. */
const VERSIONS_PER_PAGE = 10;

const VERSION_CHANGE_LABEL: Record<VersionChangeType, string> = {
  created: "Created",
  updated: "Updated",
  status_changed: "Status changed",
  restored: "Restored",
};

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export default function ProductDetailPage({ params, searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <ProductDetail params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function ProductDetail({ params, searchParams }: PageProps) {
  const access = await checkModuleAccess("products", "update");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="products" action="update" />;
  }

  // Publishing is a separate capability from editing (see the status route).
  const canPublish = hasPermission(
    access.actor.role,
    access.actor.permissions,
    "products",
    "publish",
  );
  // So is approving (S3): the approval actions live behind this one.
  const canApprove = hasPermission(
    access.actor.role,
    access.actor.permissions,
    "products",
    "approve",
  );

  const { id } = await params;
  // A malformed id is a 404, not a database cast error.
  if (!objectIdSchema.safeParse(id).success) notFound();

  const [product, options] = await Promise.all([
    getProductAdmin(id),
    loadProductFormOptions(),
  ]);
  if (!product) notFound();

  // Version history: lenient `?page=` parse so a hand-edited URL degrades
  // to page 1 instead of breaking the edit page.
  const versionQuery = parseProductVersionsQuery((await searchParams) ?? {});
  const versions = await listProductVersions(id, {
    page: versionQuery.page,
    limit: VERSIONS_PER_PAGE,
  });

  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/dashboard/products"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" data-slot="icon" />
          All products
        </Link>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">{product.name}</h1>
            <Badge variant="secondary">{product.status}</Badge>
            {product.isFeatured ? <Badge>Featured</Badge> : null}
          </div>
          <DeleteAction
            path={`/admin/products/${product.id}`}
            confirmMessage={`Delete "${product.name}"? Its images are removed too. This cannot be undone.`}
            redirect="/dashboard/products"
          />
        </div>
        <p className="mt-1 break-all text-sm text-muted-foreground">
          /{product.slug}
          {product.sku ? ` · SKU ${product.sku}` : ""}
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Product details</CardTitle>
              <CardDescription>
                Pricing, stock, categorisation and the storefront copy.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ProductForm
                mode="edit"
                product={product}
                categories={options.categories}
                brands={options.brands}
                canPublish={canPublish}
              />
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <ImageManager
                productId={product.id}
                images={product.images}
                canEdit
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Version history</CardTitle>
              <CardDescription>
                Every create, edit, status change and restore — newest first.
                Restoring re-applies a snapshot as a new version; history is
                never rewritten.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {versions.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No history recorded yet.
                </p>
              ) : (
                versions.items.map((entry) => (
                  <div key={entry.id} className="rounded-md border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">v{entry.version}</Badge>
                        <Badge variant="secondary">
                          {VERSION_CHANGE_LABEL[entry.changeType]}
                        </Badge>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {entry.changedBy ? entry.changedBy.name : "System"} ·{" "}
                        {new Date(entry.createdAt).toLocaleString("en-GB")}
                      </span>
                    </div>

                    {entry.changedFields.length > 0 ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Changed: {entry.changedFields.join(", ")}
                      </p>
                    ) : null}
                    {entry.note ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {entry.note}
                      </p>
                    ) : null}

                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-muted-foreground">
                        Snapshot
                      </summary>
                      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
                        <dt className="text-muted-foreground">Name</dt>
                        <dd className="break-all">{entry.snapshot.name}</dd>
                        <dt className="text-muted-foreground">Slug</dt>
                        <dd className="break-all">{entry.snapshot.slug}</dd>
                        <dt className="text-muted-foreground">Price</dt>
                        <dd className="tabular-nums">
                          {formatPrice(entry.snapshot.price)}
                          {entry.snapshot.compareAtPrice
                            ? ` (was ${formatPrice(entry.snapshot.compareAtPrice)})`
                            : ""}
                        </dd>
                        <dt className="text-muted-foreground">Stock</dt>
                        <dd className="tabular-nums">{entry.snapshot.stock}</dd>
                        <dt className="text-muted-foreground">Status</dt>
                        <dd>{entry.snapshot.status}</dd>
                        <dt className="text-muted-foreground">SKU</dt>
                        <dd>{entry.snapshot.sku ?? "—"}</dd>
                        <dt className="text-muted-foreground">Category</dt>
                        <dd>{entry.snapshot.categoryName ?? "—"}</dd>
                        <dt className="text-muted-foreground">Brand</dt>
                        <dd>{entry.snapshot.brandName ?? "—"}</dd>
                        <dt className="text-muted-foreground">Featured</dt>
                        <dd>{entry.snapshot.isFeatured ? "Yes" : "No"}</dd>
                        <dt className="text-muted-foreground">Tags</dt>
                        <dd className="break-all">
                          {entry.snapshot.tags.length > 0
                            ? entry.snapshot.tags.join(", ")
                            : "—"}
                        </dd>
                      </dl>
                      <p className="mt-2 whitespace-pre-wrap text-xs text-muted-foreground">
                        {entry.snapshot.description}
                      </p>
                    </details>

                    <div className="mt-2">
                      <VersionRestoreAction
                        productId={product.id}
                        versionId={entry.id}
                        version={entry.version}
                      />
                    </div>
                  </div>
                ))
              )}

              {versions.meta.totalPages > 1 ? (
                <div className="flex items-center justify-between text-xs">
                  {versions.meta.hasPrevPage ? (
                    <Link
                      href={`/dashboard/products/${product.id}?page=${versionQuery.page - 1}`}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      Previous
                    </Link>
                  ) : (
                    <span />
                  )}
                  <span className="text-muted-foreground">
                    Page {versions.meta.page} of {versions.meta.totalPages}
                  </span>
                  {versions.meta.hasNextPage ? (
                    <Link
                      href={`/dashboard/products/${product.id}?page=${versionQuery.page + 1}`}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      Next
                    </Link>
                  ) : (
                    <span />
                  )}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Status</CardTitle>
              <CardDescription>
                Only published products appear on the storefront.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ProductStatusControl
                productId={product.id}
                status={product.status}
                publishAt={product.publishAt}
                canPublish={canPublish}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Approval</CardTitle>
              <CardDescription>
                Moderator-created products await a reviewer before they can
                be published.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ApprovalControl
                productId={product.id}
                approval={product.approval}
                canApprove={canApprove}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Sales</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Units sold</span>
                <span className="tabular-nums">{product.soldCount}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">In stock</span>
                <span className="tabular-nums">{product.stock}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Images</span>
                <span className="tabular-nums">{product.images.length}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Last updated</span>
                <span>{new Date(product.updatedAt).toLocaleString("en-GB")}</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
