import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { CustomerStatusBadge } from "@/components/dashboard/customer-status-badge";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { checkModuleAccess } from "@/lib/auth/guards";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseCustomersQuery } from "@/lib/validations/customer.schema";
import { listCustomers } from "@/services/customers.service";

export const metadata = { title: "Customers" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * `/dashboard/customers` — customer accounts for staff holding
 * `customers:view`. Staff (moderators, Super Admin) never appear here;
 * they live behind their own management screens. Query params parse
 * leniently, and a moderator without the permission sees AccessDenied
 * instead of data.
 */
export default function CustomersPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading customers…</p>}>
      <CustomerList searchParams={searchParams} />
    </Suspense>
  );
}

async function CustomerList({ searchParams }: PageProps) {
  const access = await checkModuleAccess("customers", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="customers" action="view" />;
  }

  const query = parseCustomersQuery(flattenSearchParams(await searchParams));
  const { items, meta } = await listCustomers(query);

  const filterParams: Record<string, string | undefined> = {
    q: query.q,
    status: query.status === "all" ? undefined : query.status,
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Customers</h1>
        <p className="text-sm text-muted-foreground">
          {meta.total} registered customer{meta.total === 1 ? "" : "s"}.
        </p>
      </header>

      <form
        method="get"
        className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Input
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Name, email or phone"
          aria-label="Search customers"
          className="lg:col-span-2"
        />
        <NativeSelect name="status" defaultValue={query.status} aria-label="Status">
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="blocked">Blocked</option>
        </NativeSelect>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" className="flex-1">
            Apply
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/customers">Reset</Link>
          </Button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No customers match this view</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Adjust the filters above — new registrations arrive here instantly.
          </p>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Customer</th>
                    <th className="px-4 py-2.5 font-medium">Phone</th>
                    <th className="px-4 py-2.5 font-medium">Registered</th>
                    <th className="px-4 py-2.5 font-medium">Last login</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} className="border-b last:border-0 hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{item.name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {item.email}
                          </p>
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {item.phone ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(item.createdAt).toLocaleDateString("en-GB")}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {item.lastLoginAt
                          ? new Date(item.lastLoginAt).toLocaleString("en-GB")
                          : "Never"}
                      </td>
                      <td className="px-4 py-3">
                        <CustomerStatusBadge isBlocked={item.isBlocked} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/dashboard/customers/${item.id}`}>View</Link>
                          </Button>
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

      <ListPagination
        meta={meta}
        basePath="/dashboard/customers"
        params={filterParams}
      />
    </div>
  );
}
