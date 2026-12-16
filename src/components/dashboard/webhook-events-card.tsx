import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { courierLabel } from "@/components/store/shipment-status-badge";
import type { WebhookEventStatus } from "@/config/constants";
import { listWebhookEventsQuerySchema } from "@/lib/validations/webhook.schema";
import { listWebhookEvents } from "@/services/webhooks.service";

const LABELS: Record<WebhookEventStatus, string> = {
  received: "Received",
  processed: "Processed",
  ignored: "Ignored",
  failed: "Failed",
};

const TONES: Record<WebhookEventStatus, string> = {
  received: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  processed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  ignored: "bg-muted text-muted-foreground",
  failed: "bg-destructive/15 text-destructive",
};

/**
 * Raw courier webhook log on `/dashboard/shipments` (Phase 16 — §7):
 * the ten most recent signed events with their outcome, so a provider
 * that is retrying, being ignored or failing is visible without
 * opening the database. Read-only — the API behind it needs
 * `courier:view`, which this page already enforces.
 */
export async function WebhookEventsCard() {
  const { items, meta } = await listWebhookEvents(
    listWebhookEventsQuerySchema.parse({ page: 1, limit: 10 }),
  );

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Courier webhook events</CardTitle>
        <p className="text-xs text-muted-foreground">
          {meta.total === 0
            ? "No signed events have arrived yet."
            : `Latest ${items.length} of ${meta.total} raw event${meta.total === 1 ? "" : "s"} — stored exactly as the provider sent them.`}
        </p>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            Nothing has posted to <code>/api/webhooks/courier/…</code> yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                  <th className="px-2 py-2 font-medium">Received</th>
                  <th className="px-2 py-2 font-medium">Provider</th>
                  <th className="px-2 py-2 font-medium">Event</th>
                  <th className="px-2 py-2 font-medium">Tracking number</th>
                  <th className="px-2 py-2 font-medium">Outcome</th>
                  <th className="px-2 py-2 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b last:border-0 hover:bg-muted/40"
                  >
                    <td className="px-2 py-3 text-xs text-muted-foreground">
                      {new Date(item.receivedAt).toLocaleString("en-GB")}
                    </td>
                    <td className="px-2 py-3">{courierLabel(item.provider)}</td>
                    <td className="px-2 py-3 font-mono text-xs">{item.type}</td>
                    <td className="px-2 py-3 font-mono text-xs">
                      {item.trackingNumber ?? "—"}
                    </td>
                    <td className="px-2 py-3">
                      <span
                        className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${TONES[item.status]}`}
                      >
                        {LABELS[item.status]}
                      </span>
                    </td>
                    <td className="px-2 py-3 text-xs text-muted-foreground">
                      {item.error ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
