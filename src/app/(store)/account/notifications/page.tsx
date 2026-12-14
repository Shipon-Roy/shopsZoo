import { Bell } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import type { Metadata } from "next";
import { Suspense } from "react";

import {
  MarkAllReadButton,
  NotificationReadButton,
} from "@/components/dashboard/notification-actions";
import { Badge } from "@/components/ui/badge";
import { PageSkeleton } from "@/components/store/skeletons";
import { SignInPrompt } from "@/components/store/sign-in-prompt";
import { getSessionUser } from "@/lib/auth/session";
import {
  NOTIFICATION_FALLBACK_ICON,
  NOTIFICATION_ICONS,
  NOTIFICATION_LABELS,
} from "@/lib/notification-display";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseNotificationsQuery } from "@/lib/validations/notification.schema";
import {
  listNotifications,
  unreadCount,
} from "@/services/notifications.service";

export const metadata: Metadata = {
  title: "Notifications",
  description: "Order and review updates on ShopsZoo",
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * `/account/notifications` — the customer's own inbox (Phase 15), the
 * read surface for every `notifyUser()` row: order placed/confirmed/
 * processing/shipped/delivered/cancelled/returned and review verdicts.
 *
 * Every row came from a real server event; this page only reads and
 * marks them, scoped to the session's own id by the service. Guests
 * get a sign-in prompt; query params parse leniently (a bad address-bar
 * value must never 500 a page).
 */
export default function AccountNotificationsPage({ searchParams }: PageProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
      <Suspense fallback={<PageSkeleton />}>
        <InboxSection searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function InboxSection({ searchParams }: PageProps) {
  await connection();

  const user = await getSessionUser();
  if (!user) {
    return <SignInPrompt title="your notifications" next="/account/notifications" />;
  }

  const query = parseNotificationsQuery(flattenSearchParams(await searchParams));

  const [{ items, meta }, unread] = await Promise.all([
    listNotifications(user.id, query),
    unreadCount(user.id),
  ]);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {unread > 0 ? (
            <>
              <span className="font-medium text-foreground">{unread}</span> unread ·{" "}
            </>
          ) : null}
          {meta.total} row{meta.total === 1 ? "" : "s"} in this view — order and review
          updates only, no marketing.
        </p>

        <div className="flex items-center gap-2">
          <div className="flex gap-1" role="group" aria-label="Filter">
            <Link
              href="/account/notifications"
              className={
                query.status === "all"
                  ? "rounded-md bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary"
                  : "rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              }
            >
              All
            </Link>
            <Link
              href="/account/notifications?status=unread"
              className={
                query.status === "unread"
                  ? "rounded-md bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary"
                  : "rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              }
            >
              Unread{unread > 0 ? ` (${unread})` : ""}
            </Link>
          </div>
          <MarkAllReadButton
            disabled={unread === 0}
            basePath="/account/notifications"
          />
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
              : "Order updates and review verdicts arrive here as they happen."}
          </p>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {items.map((item) => {
            const Icon = NOTIFICATION_ICONS[item.type] ?? NOTIFICATION_FALLBACK_ICON;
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
                    <Badge variant="secondary">
                      {NOTIFICATION_LABELS[item.type] ?? item.type}
                    </Badge>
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
                        <Link
                          href={item.link}
                          className="underline-offset-2 hover:underline"
                        >
                          Open
                        </Link>
                      </>
                    ) : null}
                  </p>
                </div>

                {!item.read ? (
                  <NotificationReadButton
                    id={item.id}
                    basePath="/account/notifications"
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {meta.totalPages > 1 ? (
        <nav className="flex items-center justify-center gap-2" aria-label="Pagination">
          {Array.from({ length: meta.totalPages }, (_, index) => index + 1).map(
            (page) => (
              <Link
                key={page}
                href={{
                  pathname: "/account/notifications",
                  query: {
                    ...(query.status === "unread" ? { status: "unread" } : {}),
                    ...(page > 1 ? { page: String(page) } : {}),
                  },
                }}
                className={
                  page === meta.page
                    ? "rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
                    : "rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                }
              >
                {page}
              </Link>
            ),
          )}
        </nav>
      ) : null}

      <p className="text-center text-xs text-muted-foreground">
        Looking for a past order?{" "}
        <Link href="/orders" className="underline-offset-2 hover:underline">
          Order history
        </Link>{" "}
        ·{" "}
        <Link href="/account" className="underline-offset-2 hover:underline">
          Account settings
        </Link>
      </p>
    </div>
  );
}
