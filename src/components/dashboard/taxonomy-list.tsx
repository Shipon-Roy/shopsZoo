import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { DeleteAction } from "@/components/dashboard/delete-action";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { TaxonomyForm, type TaxonomyRecord } from "@/components/dashboard/taxonomy-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { checkModuleAccess } from "@/lib/auth/guards";
import { hasPermission, type PermissionModule } from "@/lib/permissions";
import { flattenSearchParams } from "@/lib/utils/query";
import { objectIdSchema } from "@/lib/validations/common";
import { parseTaxonomyQuery } from "@/lib/validations/admin.schema";
import type { PaginationMeta } from "@/types/api";
import {
  getBrandAdmin,
  listBrandsAdmin,
} from "@/services/brands.service";
import {
  getCategoryAdmin,
  listCategoriesAdmin,
  listCategoryOptions,
} from "@/services/categories.service";

/** The columns both tables share (categories add a sort order). */
interface TaxonomyRow {
  id: string;
  name: string;
  slug: string;
  description?: string;
  /** `null` = top-level category (Phase 13). */
  parent?: string | null;
  isActive: boolean;
  sortOrder?: number;
  productCount: number;
  publishedCount: number;
  updatedAt: Date;
}

interface TaxonomyListProps {
  kind: "category" | "brand";
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
] as const;

/**
 * Shared server component behind `/dashboard/categories` and
 * `/dashboard/brands`.
 *
 * Both resources have the same shape (name, slug, description, active flag,
 * product counts) and the same permission model, so the table, filters and
 * create/edit panel live here and the two pages stay thin.
 */
export async function TaxonomyList({ kind, searchParams }: TaxonomyListProps) {
  const isCategory = kind === "category";
  const moduleKey: PermissionModule = isCategory ? "categories" : "brands";
  const title = isCategory ? "Categories" : "Brands";
  const listPath = `/dashboard/${moduleKey}`;

  const access = await checkModuleAccess(moduleKey, "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module={moduleKey} action="view" />;
  }

  const { actor } = access;
  const canCreate = hasPermission(actor.role, actor.permissions, moduleKey, "create");
  const canUpdate = hasPermission(actor.role, actor.permissions, moduleKey, "update");
  const canDelete = hasPermission(actor.role, actor.permissions, moduleKey, "delete");

  const raw = flattenSearchParams(await searchParams);
  const query = parseTaxonomyQuery(raw);

  const editId = raw.edit;
  if (editId !== undefined && !objectIdSchema.safeParse(editId).success) notFound();

  // Two concrete return types union awkwardly, so normalise both to the
  // shared row shape the table renders.
  async function loadRows(): Promise<{ items: TaxonomyRow[]; meta: PaginationMeta }> {
    if (isCategory) {
      const result = await listCategoriesAdmin(query);
      return { items: result.items, meta: result.meta };
    }
    const result = await listBrandsAdmin(query);
    return { items: result.items, meta: result.meta };
  }

  async function loadEditing(): Promise<TaxonomyRecord | null> {
    if (!editId) return null;
    return isCategory ? getCategoryAdmin(editId) : getBrandAdmin(editId);
  }

  const [listing, editing] = await Promise.all([loadRows(), loadEditing()]);
  if (editId && !editing) notFound();

  // Every category (for the parent select and the table's "under X"
  // hint). One indexed query — the categories page is the only caller.
  const allCategories = isCategory ? await listCategoryOptions() : [];
  const nameById = new Map(allCategories.map((option) => [option.id, option.name]));

  // A category may not become its own ancestor, and the form must not
  // even offer the choice: exclude the row being edited plus everything
  // beneath it. The server re-walks the chain regardless (belt and braces).
  const blockedParents = new Set<string>();
  if (editing) {
    const childrenOf = new Map<string, string[]>();
    for (const option of allCategories) {
      if (!option.parent) continue;
      const bucket = childrenOf.get(option.parent);
      if (bucket) bucket.push(option.id);
      else childrenOf.set(option.parent, [option.id]);
    }

    const queue = [editing.id];
    while (queue.length > 0) {
      const current = queue.shift()!;
      blockedParents.add(current);
      for (const child of childrenOf.get(current) ?? []) {
        if (!blockedParents.has(child)) queue.push(child);
      }
    }
  }

  const parentOptions = allCategories
    .filter((option) => !blockedParents.has(option.id))
    .map((option) => ({ id: option.id, name: option.name }));

  const filterParams: Record<string, string | undefined> = {
    q: query.q,
    status: query.status === "all" ? undefined : query.status,
  };

  const showForm = raw.new !== undefined || editing !== null;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">
            {listing.meta.total} {title.toLowerCase()} in the catalogue.
          </p>
        </div>
        {canCreate ? (
          <Button asChild variant={showForm ? "outline" : "default"}>
            <Link href={showForm ? listPath : `${listPath}?new=1`}>
              <Plus className="size-4" data-slot="icon" />
              New {kind}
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
          placeholder={`Search ${title.toLowerCase()}`}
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
            <Link href={listPath}>Reset</Link>
          </Button>
        </div>
      </form>

      {showForm ? (
        <Card>
          <CardContent className="pt-6">
            <TaxonomyForm
              kind={kind}
              initial={editing ?? undefined}
              parents={parentOptions}
            />
          </CardContent>
        </Card>
      ) : null}

      {listing.items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No {title.toLowerCase()} found</p>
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
                    <th className="px-4 py-2.5 font-medium">Name</th>
                    <th className="px-4 py-2.5 font-medium">Slug</th>
                    {isCategory ? (
                      <th className="px-4 py-2.5 text-right font-medium">Order</th>
                    ) : null}
                    <th className="px-4 py-2.5 text-right font-medium">Products</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Updated</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listing.items.map((row) => (
                    <tr key={row.id} className="border-b last:border-0 hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <p className="font-medium">{row.name}</p>
                        {row.parent ? (
                          <p className="text-xs text-muted-foreground">
                            under {nameById.get(row.parent) ?? "parent category"}
                          </p>
                        ) : null}
                        {row.description ? (
                          <p className="max-w-md truncate text-xs text-muted-foreground">
                            {row.description}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{row.slug}</td>
                      {isCategory ? (
                        <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                          {row.sortOrder ?? 0}
                        </td>
                      ) : null}
                      <td className="px-4 py-3 text-right tabular-nums">
                        {row.publishedCount}
                        <span className="text-muted-foreground"> / {row.productCount}</span>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={row.isActive ? "default" : "secondary"}>
                          {row.isActive ? "active" : "inactive"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(row.updatedAt).toLocaleDateString("en-GB")}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {canUpdate ? (
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`${listPath}?edit=${row.id}`}>Edit</Link>
                            </Button>
                          ) : null}
                          {canDelete ? (
                            <DeleteAction
                              path={`/admin/${moduleKey}/${row.id}`}
                              confirmMessage={`Delete ${kind} "${row.name}"?`}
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

      <ListPagination meta={listing.meta} basePath={listPath} params={filterParams} />
    </div>
  );
}
