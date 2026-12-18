import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { DeleteAction } from "@/components/dashboard/delete-action";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { ModeratorForm } from "@/components/dashboard/moderator-form";
import { ModeratorToggleBlock } from "@/components/dashboard/moderator-toggle-block";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { checkModuleAccess } from "@/lib/auth/guards";
import { flattenSearchParams } from "@/lib/utils/query";
import { objectIdSchema } from "@/lib/validations/common";
import { listModeratorsQuerySchema } from "@/lib/validations/moderator.schema";
import {
  getModerator,
  getPermissionCatalogGrouped,
  listModerators,
} from "@/services/moderators.service";

const LIST_PATH = "/dashboard/moderators";

interface ModeratorListProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * Server component behind `/dashboard/moderators`.
 *
 * Staff holding `moderators:view` can read the team list; every write
 * (create, profile/block edit, permission replacement, delete) is Super
 * Admin only on the API, so the controls render only for that role.
 * `?new` / `?edit=<id>` open the form panel, matching the coupons page.
 */
export async function ModeratorList({ searchParams }: ModeratorListProps) {
  const access = await checkModuleAccess("moderators", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="moderators" action="view" />;
  }

  const canManage = access.actor.role === "super_admin";

  const raw = flattenSearchParams(await searchParams);
  const parsedQuery = listModeratorsQuerySchema.safeParse(raw);
  const query = parsedQuery.success
    ? parsedQuery.data
    : listModeratorsQuerySchema.parse({});

  const editId = raw.edit;
  if (editId !== undefined && !objectIdSchema.safeParse(editId).success) {
    notFound();
  }

  const [listing, editing, catalog] = await Promise.all([
    listModerators(query),
    editId ? getModerator(editId) : Promise.resolve(null),
    getPermissionCatalogGrouped(),
  ]);

  if (editId && !editing) notFound();

  const filterParams: Record<string, string | undefined> = {
    q: query.q,
    isBlocked: query.isBlocked === "all" ? undefined : query.isBlocked,
  };

  const showForm = canManage && (raw.new !== undefined || editing !== null);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Moderators</h1>
          <p className="text-sm text-muted-foreground">
            {listing.meta.total} moderator
            {listing.meta.total === 1 ? "" : "s"} with explicit module
            permissions.
          </p>
        </div>
        {canManage ? (
          <Button asChild variant={showForm ? "outline" : "default"}>
            <Link href={showForm ? LIST_PATH : `${LIST_PATH}?new=1`}>
              {showForm ? null : <Plus className="size-4" data-slot="icon" />}
              {showForm ? "Close form" : "New moderator"}
            </Link>
          </Button>
        ) : null}
      </header>

      {!canManage ? (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          Moderator accounts and permissions can be changed only by a Super
          Admin. You can review the team below.
        </p>
      ) : null}

      <form
        method="get"
        className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Input
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Search name or email"
          aria-label="Search moderators"
          className="lg:col-span-2"
        />
        <NativeSelect
          name="isBlocked"
          defaultValue={query.isBlocked}
          aria-label="Status"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="blocked">Blocked</option>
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
            <ModeratorForm
              key={editing?.id ?? "new"}
              initial={editing ?? undefined}
              catalog={catalog}
            />
          </CardContent>
        </Card>
      ) : null}

      {listing.items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No moderators match this view</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Adjust the filters above, or create a moderator account.
          </p>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Moderator</th>
                    <th className="px-4 py-2.5 font-medium">Phone</th>
                    <th className="px-4 py-2.5 font-medium">Permissions</th>
                    <th className="px-4 py-2.5 font-medium">Last login</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listing.items.map((row) => (
                    <tr
                      key={row.id}
                      className="border-b last:border-0 hover:bg-muted/40"
                    >
                      <td className="px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{row.name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {row.email}
                          </p>
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {row.phone ?? "—"}
                      </td>
                      <td className="px-4 py-3">
                        {row.permissions.length === 0 ? (
                          <span className="text-xs text-muted-foreground">
                            No permissions
                          </span>
                        ) : (
                          <span
                            className="block max-w-64 truncate text-xs text-muted-foreground"
                            title={row.permissions.join(", ")}
                          >
                            {row.permissions.length} granted:{" "}
                            {row.permissions.join(", ")}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {row.lastLoginAt
                          ? new Date(row.lastLoginAt).toLocaleString("en-GB")
                          : "Never"}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={row.isBlocked ? "destructive" : "secondary"}
                        >
                          {row.isBlocked ? "Blocked" : "Active"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        {canManage ? (
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`${LIST_PATH}?edit=${row.id}`}>
                                Edit
                              </Link>
                            </Button>
                            <ModeratorToggleBlock
                              moderatorId={row.id}
                              name={row.name}
                              isBlocked={row.isBlocked}
                            />
                            <DeleteAction
                              path={`/moderators/${row.id}`}
                              confirmMessage={`Delete moderator ${row.email}? This cannot be undone.`}
                            />
                          </div>
                        ) : (
                          <span className="block text-right text-muted-foreground">
                            —
                          </span>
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
        meta={listing.meta}
        basePath={LIST_PATH}
        params={filterParams}
      />
    </div>
  );
}
