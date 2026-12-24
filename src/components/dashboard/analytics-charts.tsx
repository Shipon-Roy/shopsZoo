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
import type { AnalyticsReport } from "@/services/analytics.service";

/**
 * The four charts of `/dashboard/analytics`.
 *
 * Pure presentation: the server computes every series (zero-filled,
 * UTC days, cancelled orders excluded from revenue) and passes plain
 * data here — no aggregation happens on the client, and nothing is
 * fetched behind the page's back. Renders an honest empty state when
 * the window contains no sales instead of drawing a fake line.
 */

const STATUS_COLORS: Record<string, string> = {
  pending: "#f59e0b",
  confirmed: "#0ea5e9",
  processing: "#6366f1",
  shipped: "#3b82f6",
  delivered: "#10b981",
  cancelled: "#ef4444",
};

const AXIS_TICK = { fill: "var(--muted-foreground)", fontSize: 11 };
const AXIS_STROKE = "var(--muted-foreground)";
const GRID_STROKE = "var(--border)";

const AREA_COLOR = "#6366f1";
const CUSTOMER_COLOR = "#0ea5e9";
const TOP_COLOR = "#10b981";

function ChartFrame({ children }: { children: ReactNode }) {
  return (
    <div className="h-64 w-full" role="img" aria-label="Analytics chart">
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

export function AnalyticsCharts({ report }: { report: AnalyticsReport }) {
  const revenueData = report.revenueByDay.map((day) => ({
    ...day,
    label: day.date.slice(5),
  }));
  const customerData = report.customersByDay.map((day) => ({
    ...day,
    label: day.date.slice(5),
  }));
  const statusData = report.ordersByStatus;
  // Horizontal bars read top-down: reverse so the best seller lands on top.
  const topData = [...report.topProducts].reverse();
  const hasSales = report.summary.orders > 0;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* --- revenue by day --------------------------------------- */}
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="text-base">Revenue by day</CardTitle>
          <CardDescription>
            Non-cancelled order totals per UTC day, gaps shown as zero.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChartFrame>
            <AreaChart data={revenueData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="revenueFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={AREA_COLOR} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={AREA_COLOR} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={AXIS_TICK}
                stroke={AXIS_STROKE}
                minTickGap={28}
              />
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
                stroke={AREA_COLOR}
                strokeWidth={2}
                fill="url(#revenueFill)"
                name="revenue"
              />
            </AreaChart>
          </ChartFrame>
        </CardContent>
      </Card>

      {/* --- orders by status ------------------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Orders by status</CardTitle>
          <CardDescription>
            Every status in the window — cancellations included.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {statusData.length === 0 ? (
            <EmptyChart message="No orders were placed in this window." />
          ) : (
            <ChartFrame>
              <PieChart>
                <Pie
                  data={statusData}
                  dataKey="count"
                  nameKey="status"
                  innerRadius={56}
                  outerRadius={88}
                  paddingAngle={2}
                  label={(entry) => {
                    // The render props are intentionally generic in
                    // recharts' types — the row shape comes from our data.
                    const row = entry as unknown as { status: string; count: number };
                    return `${row.status}: ${row.count}`;
                  }}
                >
                  {statusData.map((row) => (
                    <Cell
                      key={row.status}
                      fill={STATUS_COLORS[row.status] ?? "#94a3b8"}
                    />
                  ))}
                </Pie>
                <Tooltip {...CHART_TOOLTIP_PROPS} />
              </PieChart>
            </ChartFrame>
          )}
        </CardContent>
      </Card>

      {/* --- new customers ---------------------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">New customers</CardTitle>
          <CardDescription>
            Accounts registered per UTC day (customer role only).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChartFrame>
            <BarChart data={customerData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={AXIS_TICK}
                stroke={AXIS_STROKE}
                minTickGap={28}
              />
              <YAxis tick={AXIS_TICK} stroke={AXIS_STROKE} allowDecimals={false} width={40} />
              <Tooltip {...CHART_TOOLTIP_PROPS} />
              <Bar dataKey="count" fill={CUSTOMER_COLOR} name="signups" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ChartFrame>
        </CardContent>
      </Card>

      {/* --- top products ----------------------------------------- */}
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="text-base">Top products</CardTitle>
          <CardDescription>
            Revenue from item snapshots — names and prices as sold,
            cancelled orders excluded.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {topData.length === 0 ? (
            <EmptyChart
              message={
                hasSales
                  ? "No product lines in this window."
                  : "No sales in this window — the chart will fill in as orders arrive."
              }
            />
          ) : (
            <ChartFrame>
              <BarChart
                data={topData}
                layout="vertical"
                margin={{ top: 8, right: 16, left: 0, bottom: 0 }}
              >
                <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tick={AXIS_TICK} stroke={AXIS_STROKE} />
                <YAxis
                  type="category"
                  dataKey="name"
                  tick={AXIS_TICK}
                  stroke={AXIS_STROKE}
                  width={140}
                />
                <Tooltip
                  {...CHART_TOOLTIP_PROPS}
                  formatter={(value, name) =>
                    name === "revenue"
                      ? [formatPrice(Number(value)), name]
                      : [value, name]
                  }
                />
                <Bar dataKey="revenue" fill={TOP_COLOR} name="revenue" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ChartFrame>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
