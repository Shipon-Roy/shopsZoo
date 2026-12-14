import {
  AlertTriangle,
  Bell,
  ShoppingCart,
  Star,
  Truck,
  Undo2,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { LucideIcon } from "lucide-react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ListPagination } from "@/components/dashboard/list-pagination";
import {
  MarkAllReadButton,
  NotificationReadButton,
} from "@/components/dashboard/notification-actions";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { checkModuleAccess } from "@/lib/auth/guards";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseNotificationsQuery } from "@/lib/validations/notification.schema";
import {
  listNotifications,
  unreadCount,
  type NotificationType,
} from "@/services/notifications.service";

export const metadata = { title: "Notifications" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const TYPE_ICON: Record<NotificationType, LucideIcon> = {
  order_placed: ShoppingCart,
  review_pending: Star,
  low_stock: AlertTriangle,
  order_cancelled: XCircle,
  order_returned: Undo2,
  delivery_failed: Truck,
};

const TYPE_LABEL: Record<NotificationType, string> = {
  order_placed: "Order",
  review_pending: "Review",
  low_stock: "Stock",
  order_cancelled: "Cancelled",
  order_returned: "Returned",
  delivery_failed: "Delivery",
};

/**
 * `/dashboard/notifications` — the signed-in staff member's in-app
 * inbox for staff holding `notifications:view`. Every row came from a
 * real server event (see notifications.service); this page only reads
 * and marks them. Query params parse leniently.
 */
export default function NotificationsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading notifications…</p>}>
      <NotificationInbox searchParams={searchParams} />
    </Suspense>
  );
}

async function NotificationInbox({ searchParams }: PageProps) {
  const access = await checkModuleAccess("notifications", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="notifications" action="view" />;
  }

  const query = parseNotificationsQuery(flattenSearchParams(await searchParams));
  const [{ items, meta }, unread] = await Promise.all([
    listNotifications(access.actor.id, query),
    unreadCount(access.actor.id),
  ]);

  const filterParams: Record<string, string | undefined> = {
    status: query.status === "all" ? undefined : query.status,
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
          <p className="text-sm text-muted-foreground">
            {unread > 0 ? (
              <>
                <span className="font-medium text-foreground">{unread}</span> unread ·{" "}
              </>
            ) : null}
            {meta.total} row{meta.total === 1 ? "" : "s"} in this view — every one of
            them from a real event.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex gap-1" role="group" aria-label="Filter">
            <Link
              href="/dashboard/notifications"
              className={
                query.status === "all"
                  ? "rounded-md bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary"
                  : "rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              }
            >
              All
            </Link>
            <Link
              href="/dashboard/notifications?status=unread"
              className={
                query.status === "unread"
                  ? "rounded-md bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary"
                  : "rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              }
            >
              Unread{unread > 0 ? ` (${unread})` : ""}
            </Link>
          </div>
          <MarkAllReadButton disabled={unread === 0} />
        </div>
      </header>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <Bell className="mx-auto mb-2 size-5 text-muted-foreground" data-slot="icon" />
          <p className="text-sm font-medium">
            {query.status === "unread" ? "You are all caught up" : "No notifications yet"}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {query.status === "unread"
              ? "Every notification has been read."
              : "New orders, pending reviews and stock alerts arrive here as they happen."}
          </p>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y">
              {items.map((item) => {
                const Icon = TYPE_ICON[item.type] ?? Bell;
                const title = (
                  <span className={item.read ? "font-medium" : "font-semibold"}>
                    {item.title}
                  </span>
                );

                return (
                  <li
                    key={item.id}
                    className={
                      item.read
                        ? "flex items-start gap-3 px-4 py-3"
                        : "flex items-start gap-3 border-l-2 border-primary bg-primary/5 px-4 py-3"
                    }
                    data-read={item.read}
                  >
                    <span
                      className={
                        item.read
                          ? "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
                          : "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary"
                      }
                    >
                      <Icon className="size-4" data-slot="icon" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {item.link ? (
                          <Link href={item.link} className="hover:underline">
                            {title}
                          </Link>
                        ) : (
                          title
                        )}
                        <Badge variant="secondary">{TYPE_LABEL[item.type] ?? item.type}</Badge>
                        {!item.read ? (
                          <span className="text-xs font-medium text-primary">Unread</span>
                        ) : null}
                      </div>

                      {item.body ? (
                        <p className="mt-0.5 break-words text-sm text-muted-foreground">
                          {item.body}
                        </p>
                      ) : null}

                      <p className="mt-1 text-xs text-muted-foreground">
                        {new Date(item.createdAt).toLocaleString("en-GB")}
                        {item.link ? (
                          <>
                            {" · "}
                            <Link href={item.link} className="underline-offset-2 hover:underline">
                              Open
                            </Link>
                          </>
                        ) : null}
                      </p>
                    </div>

                    {!item.read ? <NotificationReadButton id={item.id} /> : null}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      <ListPagination
        meta={meta}
        basePath="/dashboard/notifications"
        params={filterParams}
      />
    </div>
  );
}
