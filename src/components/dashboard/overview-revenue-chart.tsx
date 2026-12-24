"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { CHART_TOOLTIP_PROPS } from "@/components/dashboard/chart-tooltip";
import { formatPrice } from "@/lib/utils/format";
import type { AnalyticsDayPoint } from "@/services/analytics.service";

const AREA_COLOR = "#6366f1";
const AXIS_TICK = { fill: "var(--muted-foreground)", fontSize: 10 };
const AXIS_STROKE = "var(--muted-foreground)";
const GRID_STROKE = "var(--border)";

/**
 * Compact 30-day revenue trend on the dashboard overview.
 *
 * Pure presentation: the server already computed the zero-filled daily
 * series via `getAnalyticsReport()` (UTC days, cancelled orders excluded).
 */
export function OverviewRevenueChart({
  data,
}: {
  data: AnalyticsDayPoint[];
}) {
  const chartData = data.map((day) => ({
    ...day,
    label: day.date.slice(5),
  }));

  return (
    <div
      className="h-44 w-full"
      role="img"
      aria-label="Daily non-cancelled revenue over the last 30 days"
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={chartData}
          margin={{ top: 6, right: 8, left: 0, bottom: 0 }}
        >
          <defs>
            <linearGradient id="overviewRevenueFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={AREA_COLOR} stopOpacity={0.35} />
              <stop offset="95%" stopColor={AREA_COLOR} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid
            stroke={GRID_STROKE}
            strokeDasharray="3 3"
            vertical={false}
          />
          <XAxis
            dataKey="label"
            tick={AXIS_TICK}
            stroke={AXIS_STROKE}
            tickLine={false}
            axisLine={false}
            minTickGap={24}
          />
          <YAxis
            tick={AXIS_TICK}
            stroke={AXIS_STROKE}
            tickLine={false}
            axisLine={false}
            width={54}
            tickFormatter={(value) => formatPrice(Number(value))}
          />
          <Tooltip
            {...CHART_TOOLTIP_PROPS}
            formatter={(value) => [formatPrice(Number(value)), "Revenue"]}
            labelFormatter={(label) => `Day ${String(label)}`}
          />
          <Area
            type="monotone"
            dataKey="revenue"
            name="Revenue"
            stroke={AREA_COLOR}
            strokeWidth={2}
            fill="url(#overviewRevenueFill)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
