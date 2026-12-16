import Link from "next/link";

import { SettlementActions } from "@/components/dashboard/settlement-actions";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  SETTLEMENT_STATUSES,
  type SettlementStatus,
} from "@/config/constants";
import { formatPrice } from "@/lib/utils/format";
import { parseSettlementsQuery } from "@/lib/validations/settlement.schema";
import { listSettlements } from "@/services/settlements.service";

const LABELS: Record<SettlementStatus, string> = {
  open: "Open",
  collected: "Collected",
  remitted: "Remitted",
  void: "Void",
};

const TONES: Record<SettlementStatus, string> = {
  open: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  collected: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  remitted: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  void: "bg-muted text-muted-foreground",
};

function StatusChip({ status }: { status: SettlementStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${TONES[status]}`}
    >
      {LABELS[status]}
    </span>
  );
}

/**
 * COD settlements card on `/dashboard/shipments` (Phase 16 — §7).
 *
 * Server component: it reads `?settle=` (lenient — a bad value falls
 * back to `all`, same contract as every other list page), fetches the
 * page of rows itself and renders the row actions only with
 * `courier:manage_delivery`. Filter chips preserve the other query
 * params so the shipment list's filters survive a click.
 */
export async function SettlementsCard({
  settle,
  rawParams,
  canManage,
}: {
  /** Raw `?settle=` value from the address bar. */
  settle: string;
  rawParams: Record<string, string>;
  canManage: boolean;
}) {
  const query = parseSettlementsQuery({ status: settle });
  const { items, meta } = await listSettlements(query);

  function chipHref(value: SettlementStatus | "all"): string {
    const params = new URLSearchParams(rawParams);
    if (value === "all") params.delete("settle");
    else params.set("settle", value);
    const qs = params.toString();
    return qs ? `/dashboard/shipments?${qs}` : "/dashboard/shipments";
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">COD settlements</CardTitle>
          <nav aria-label="Filter settlements" className="flex flex-wrap gap-1">
            <Link
              href={chipHref("all")}
              className={`rounded px-2 py-0.5 text-xs ${
                query.status === "all"
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted hover:bg-muted/70"
              }`}
            >
              All
            </Link>
            {SETTLEMENT_STATUSES.map((status) => (
              <Link
                key={status}
                href={chipHref(status)}
                className={`rounded px-2 py-0.5 text-xs ${
                  query.status === status
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted hover:bg-muted/70"
                }`}
              >
                {LABELS[status]}
              </Link>
            ))}
          </nav>
        </div>
        <p className="text-xs text-muted-foreground">
          {meta.total} settlement{meta.total === 1 ? "" : "s"} in this view ·{" "}
          {canManage
            ? "A row opens when a COD shipment is booked, collects on delivery and is remitted only by explicit confirmation."
            : "Reading needs courier:view; acting on a row needs courier:manage_delivery."}
        </p>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            No settlements match this view — they appear the moment a COD
            shipment is booked.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                  <th className="px-2 py-2 font-medium">Order</th>
                  <th className="px-2 py-2 font-medium">Amount</th>
                  <th className="px-2 py-2 font-medium">Status</th>
                  <th className="px-2 py-2 font-medium">Reference / reason</th>
                  <th className="px-2 py-2 font-medium">Updated</th>
                  {canManage ? (
                    <th className="px-2 py-2 text-right font-medium">Actions</th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b last:border-0 hover:bg-muted/40"
                  >
                    <td className="px-2 py-3">
                      <Link
                        href={`/dashboard/orders/${item.order}`}
                        className="hover:text-primary hover:underline"
                      >
                        {item.orderNumber}
                      </Link>
                    </td>
                    <td className="px-2 py-3 font-medium">
                      {formatPrice(item.amount)}
                    </td>
                    <td className="px-2 py-3">
                      <StatusChip status={item.status} />
                    </td>
                    <td className="px-2 py-3 text-xs text-muted-foreground">
                      {item.remittedReference ?? item.voidReason ?? "—"}
                    </td>
                    <td className="px-2 py-3 text-xs text-muted-foreground">
                      {new Date(item.updatedAt).toLocaleString("en-GB")}
                    </td>
                    {canManage ? (
                      <td className="px-2 py-3">
                        {(item.status === "open" ||
                        item.status === "collected") &&
                        canManage ? (
                          <SettlementActions
                            settlementId={item.id}
                            status={item.status}
                          />
                        ) : (
                          <span className="block text-right text-xs text-muted-foreground">
                            —
                          </span>
                        )}
                      </td>
                    ) : null}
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
