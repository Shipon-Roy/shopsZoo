import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { checkModuleAccess } from "@/lib/auth/guards";
import { PERMISSION_MODULES } from "@/lib/permissions";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseActivityLogsQuery } from "@/lib/validations/activity-log.schema";
import { listActivityLogs } from "@/services/activity-log.service";

export const metadata = { title: "Activity" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const ROLE_LABEL: Record<string, string> = {
  super_admin: "Super Admin",
  moderator: "Moderator",
  customer: "Customer",
};

/**
 * `/dashboard/activity-logs` — the append-only audit trail for staff
 * holding `activity_logs:view`. Rows are written by `recordActivity()`
 * during admin operations; nothing on this page can change them.
 * Query params parse leniently (bad address-bar values fall back to
 * defaults instead of erroring).
 */
export default function ActivityLogsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading activity…</p>}>
      <ActivityLogList searchParams={searchParams} />
    </Suspense>
  );
}

async function ActivityLogList({ searchParams }: PageProps) {
  const access = await checkModuleAccess("activity_logs", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="activity_logs" action="view" />;
  }

  const query = parseActivityLogsQuery(flattenSearchParams(await searchParams));
  const { items, meta } = await listActivityLogs(query);

  const filterParams: Record<string, string | undefined> = {
    q: query.q,
    module: query.module,
    action: query.action,
    from: query.from,
    to: query.to,
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Activity</h1>
        <p className="text-sm text-muted-foreground">
          {meta.total} entr{meta.total === 1 ? "y" : "ies"} — an append-only record of
          administrative actions.
        </p>
      </header>

      <form
        method="get"
        className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-5"
      >
        <Input
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Description, target or actor"
          aria-label="Search activity"
          className="lg:col-span-2"
        />
        <NativeSelect name="module" defaultValue={query.module ?? ""} aria-label="Module">
          <option value="">All modules</option>
          {PERMISSION_MODULES.map((module) => (
            <option key={module} value={module}>
              {module}
            </option>
          ))}
        </NativeSelect>
        <Input
          name="action"
          defaultValue={query.action ?? ""}
          placeholder="Action (e.g. updated)"
          aria-label="Action"
        />
        <div className="flex gap-2">
          <Input
            type="date"
            name="from"
            defaultValue={query.from ?? ""}
            aria-label="From date"
          />
          <Input
            type="date"
            name="to"
            defaultValue={query.to ?? ""}
            aria-label="To date"
          />
        </div>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-5">
          <Button type="submit" variant="secondary" className="flex-1 sm:flex-none">
            Apply
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/activity-logs">Reset</Link>
          </Button>
          <span className="self-center text-xs text-muted-foreground">
            Dates filter by UTC day.
          </span>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No activity matches this view</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Administrative actions land here as they happen — adjust the filters above.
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
                    <th className="px-4 py-2.5 font-medium">Actor</th>
                    <th className="px-4 py-2.5 font-medium">Event</th>
                    <th className="px-4 py-2.5 font-medium">Description</th>
                    <th className="px-4 py-2.5 font-medium">Target</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} className="border-b last:border-0 align-top hover:bg-muted/40">
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {new Date(item.createdAt).toLocaleString("en-GB")}
                      </td>
                      <td className="px-4 py-3">
                        {item.actor ? (
                          <div className="min-w-0">
                            <p className="truncate font-medium">{item.actor.name}</p>
                            <p className="truncate text-xs text-muted-foreground">
                              {item.actor.email}
                            </p>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Deleted user</span>
                        )}
                        <Badge variant="secondary" className="mt-1">
                          {ROLE_LABEL[item.actorRole] ?? item.actorRole}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge>{item.module}</Badge>{" "}
                        <span className="font-mono text-xs">{item.action}</span>
                      </td>
                      <td className="px-4 py-3">
                        <p className="min-w-48 max-w-md whitespace-normal break-words">
                          {item.description ?? "—"}
                        </p>
                        {item.metadata || item.ip ? (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-xs text-muted-foreground">
                              Details
                            </summary>
                            <pre className="mt-1 max-w-md overflow-x-auto rounded bg-muted p-2 text-xs">
                              {JSON.stringify(
                                {
                                  ...(item.ip ? { ip: item.ip } : {}),
                                  ...(item.metadata ?? {}),
                                },
                                null,
                                2,
                              )}
                            </pre>
                          </details>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {item.targetModel ?? "—"}
                        {item.targetId ? (
                          <span className="block max-w-32 truncate font-mono">
                            {item.targetId}
                          </span>
                        ) : null}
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
        basePath="/dashboard/activity-logs"
        params={filterParams}
      />
    </div>
  );
}
