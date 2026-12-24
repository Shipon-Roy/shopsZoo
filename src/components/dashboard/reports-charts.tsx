"use client";

import type { ReactElement, ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { CHART_TOOLTIP_PROPS } from "@/components/dashboard/chart-tooltip";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatPrice } from "@/lib/utils/format";
import type {
  CourierPerformanceReport,
  CodSettlementReport,
  RevenueByCategoryReport,
  SalesReport,
} from "@/services/reports.service";

/**
 * The charts of `/dashboard/reports` (Phase 15 — §13).
 *
 * Pure presentation: the server computes every series (zero-filled UTC
 * buckets, cancelled orders excluded from revenue) and passes plain
 * data here — no aggregation happens on the client. An empty window
 * renders an honest empty state instead of a fake line.
 */

const AXIS_TICK = { fill: "var(--muted-foreground)", fontSize: 11 };
const AXIS_STROKE = "var(--muted-foreground)";
const GRID_STROKE = "var(--border)";

const SALES_COLOR = "#6366f1";
const CATEGORY_COLORS = [
  "#6366f1",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#8b5cf6",
  "#14b8a6",
  "#ef4444",
];

function ChartFrame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="h-64 w-full" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        {children as ReactElement}
      </ResponsiveContainer>
    </div>
  );
}

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex h-64 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">
      {message}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sales time-series                                                   */
/* ------------------------------------------------------------------ */

export function SalesChart({ report }: { report: SalesReport }) {
  const hasSales = report.summary.orders > 0 || report.summary.cancelledOrders > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Sales over time</CardTitle>
        <CardDescription>
          Non-cancelled order totals per {report.period} bucket, empty buckets shown as
          zero · {report.since.toLocaleDateString("en-GB")} →{" "}
          {report.until.toLocaleDateString("en-GB")}.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!hasSales ? (
          <EmptyChart message="No orders in this window — the chart will fill in as orders arrive." />
        ) : (
          <ChartFrame label={`Sales by ${report.period}`}>
            <AreaChart
              data={report.buckets}
              margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={SALES_COLOR} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={SALES_COLOR} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="period" tick={AXIS_TICK} stroke={AXIS_STROKE} minTickGap={24} />
              <YAxis tick={AXIS_TICK} stroke={AXIS_STROKE} width={64} />
              <Tooltip
                {...CHART_TOOLTIP_PROPS}
                formatter={(value, name) =>
                  name === "revenue"
                    ? [formatPrice(Number(value)), name]
                    : [value, name]
                }
              />
              <Area
                type="monotone"
                dataKey="revenue"
                stroke={SALES_COLOR}
                strokeWidth={2}
                fill="url(#salesFill)"
                name="revenue"
              />
              <Area
                type="monotone"
                dataKey="discount"
                stroke="#f59e0b"
                strokeWidth={1.5}
                fill="transparent"
                strokeDasharray="4 3"
                name="discount"
              />
            </AreaChart>
          </ChartFrame>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Revenue by category                                                 */
/* ------------------------------------------------------------------ */

export function CategoryRevenueChart({ report }: { report: RevenueByCategoryReport }) {
  // Horizontal bars read top-down: reverse so the biggest category lands on top.
  const data = [...report.categories].reverse();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Revenue by category</CardTitle>
        <CardDescription>
          Item snapshots joined to each product&apos;s current category ·{" "}
          {report.totalQty} units sold.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <EmptyChart message="No non-cancelled sales yet." />
        ) : (
          <ChartFrame label="Revenue by category">
            <BarChart data={data} layout="vertical" margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" tick={AXIS_TICK} stroke={AXIS_STROKE} />
              <YAxis
                type="category"
                dataKey="name"
                tick={AXIS_TICK}
                stroke={AXIS_STROKE}
                width={130}
              />
              <Tooltip
                {...CHART_TOOLTIP_PROPS}
                formatter={(value, name) =>
                  name === "revenue"
                    ? [formatPrice(Number(value)), name]
                    : [value, name]
                }
              />
              <Bar dataKey="revenue" name="revenue" radius={[0, 3, 3, 0]}>
                {data.map((row, index) => (
                  <Cell
                    key={row.categoryId ?? row.name}
                    fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]}
                  />
                ))}
              </Bar>
            </BarChart>
          </ChartFrame>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Courier performance                                                  */
/* ------------------------------------------------------------------ */

export function CourierPerformanceChart({ report }: { report: CourierPerformanceReport }) {
  const data = [...report.couriers].reverse();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Courier performance</CardTitle>
        <CardDescription>
          Delivery rate per courier from the shipment rows ·{" "}
          {report.totals.booked} shipments booked in total.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <EmptyChart message="No shipments booked yet." />
        ) : (
          <div className="space-y-3">
            <ChartFrame label="Delivery rate by courier">
              <BarChart data={data} layout="vertical" margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" domain={[0, 100]} tick={AXIS_TICK} stroke={AXIS_STROKE} unit="%" />
                <YAxis
                  type="category"
                  dataKey="courier"
                  tick={AXIS_TICK}
                  stroke={AXIS_STROKE}
                  width={110}
                />
                <Tooltip
                  {...CHART_TOOLTIP_PROPS}
                  formatter={(value, name) => [`${value}%`, name]}
                />
                <Bar dataKey="deliveryRate" name="delivery rate" fill="#10b981" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ChartFrame>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-1 font-medium">Courier</th>
                  <th className="py-1 text-right font-medium">Booked</th>
                  <th className="py-1 text-right font-medium">Delivered</th>
                  <th className="py-1 text-right font-medium">Failed</th>
                  <th className="py-1 text-right font-medium">In transit</th>
                  <th className="py-1 text-right font-medium">Avg. delivery</th>
                </tr>
              </thead>
              <tbody>
                {report.couriers.map((row) => (
                  <tr key={row.courier} className="border-t border-border">
                    <td className="py-1.5">{row.courier}</td>
                    <td className="py-1.5 text-right tabular-nums">{row.booked}</td>
                    <td className="py-1.5 text-right tabular-nums">{row.delivered}</td>
                    <td className="py-1.5 text-right tabular-nums">{row.failed}</td>
                    <td className="py-1.5 text-right tabular-nums">{row.inTransit}</td>
                    <td className="py-1.5 text-right tabular-nums">
                      {row.avgDeliveryHours === null ? "—" : `${row.avgDeliveryHours} h`}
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

/* ------------------------------------------------------------------ */
/* COD settlement                                                      */
/* ------------------------------------------------------------------ */

const COD_BUCKETS = [
  {
    key: "collectible" as const,
    label: "Collectible",
    note: "Open orders — cash the courier still collects on delivery.",
    color: "#0ea5e9",
  },
  {
    key: "awaitingRemittance" as const,
    label: "Awaiting remittance",
    note: "Delivered — cash the courier holds and remits.",
    color: "#10b981",
  },
  {
    key: "noSettlement" as const,
    label: "No settlement",
    note: "Cancelled / returned — nothing to settle.",
    color: "#94a3b8",
  },
];

export function CodSettlementCard({ report }: { report: CodSettlementReport }) {
  const pieData = report.byStatus.map((row) => ({
    ...row,
    label: `${row.status} (${row.orders})`,
  }));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Cash on delivery</CardTitle>
        <CardDescription>
          {report.summary.orders} COD orders · {formatPrice(report.summary.value)} total
          exposure, classified by order status.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {COD_BUCKETS.map((bucket) => (
            <div key={bucket.key} className="rounded-md border border-border p-3">
              <p className="text-xs text-muted-foreground">{bucket.label}</p>
              <p
                className="mt-1 text-xl font-semibold tabular-nums"
                style={{ color: bucket.color }}
              >
                {formatPrice(report.summary[bucket.key].value)}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {report.summary[bucket.key].orders} orders · {bucket.note}
              </p>
            </div>
          ))}
        </div>

        {pieData.length === 0 ? (
          <EmptyChart message="No COD orders yet." />
        ) : (
          <div className="h-56 w-full" role="img" aria-label="COD orders by status">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  dataKey="orders"
                  nameKey="label"
                  innerRadius={48}
                  outerRadius={84}
                  paddingAngle={2}
                  label={(entry) => {
                    // The render props are intentionally generic in
                    // recharts' types — the row shape comes from our data.
                    const row = entry as unknown as { label: string };
                    return row.label;
                  }}
                >
                  {pieData.map((row, index) => (
                    <Cell
                      key={row.status}
                      fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]}
                    />
                  ))}
                </Pie>
                <Tooltip {...CHART_TOOLTIP_PROPS} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
