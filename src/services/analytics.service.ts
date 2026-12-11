import type { Types } from "mongoose";

import { USER_ROLES } from "@/lib/auth/types";
import { connectDB } from "@/lib/db";
import { NotFoundError } from "@/lib/errors/api-error";
import { Order } from "@/models/Order";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import type { AnalyticsQuery } from "@/lib/validations/analytics.schema";

/**
 * Dashboard analytics (Phase 8) — every number is a live aggregate
 * over real orders, users and reviews. There is no cache, no
 * precomputation and no sampled data: what the chart shows is exactly
 * what the collections contain at request time.
 *
 * Conventions (kept consistent across the whole report):
 * - The window is the last `days` **UTC calendar days** including
 *   today, so the day buckets line up with the activity-log filter.
 * - Revenue, order counts and AOV **exclude cancelled orders**
 *   (a cancelled order earned nothing); the status breakdown shows
 *   every status, cancelled included, so nothing is hidden.
 * - Day series are zero-filled — a day with no orders is an honest
 *   `0`, not a gap that would distort the chart.
 * - Top products come from the order item snapshots (name/price as
 *   sold), so a deleted product still reports its real numbers.
 */

const DAY_MS = 86_400_000;
const TOP_PRODUCTS_LIMIT = 10;

export interface AnalyticsDayPoint {
  /** `YYYY-MM-DD` (UTC). */
  date: string;
  revenue: number;
  orders: number;
}

export interface AnalyticsCustomerDay {
  /** `YYYY-MM-DD` (UTC). */
  date: string;
  count: number;
}

export interface AnalyticsStatusCount {
  status: string;
  count: number;
}

export interface AnalyticsTopProduct {
  productId: string;
  name: string;
  slug: string;
  qty: number;
  revenue: number;
}

export interface AnalyticsSummary {
  /** Sum of order totals, cancelled orders excluded. */
  revenue: number;
  /** Non-cancelled orders placed in the window. */
  orders: number;
  cancelledOrders: number;
  /** `revenue / orders`, 0 when there are no orders. */
  aov: number;
  newCustomers: number;
}

export interface AnalyticsReport {
  days: number;
  /** First UTC midnight of the window. */
  since: Date;
  generatedAt: Date;
  summary: AnalyticsSummary;
  revenueByDay: AnalyticsDayPoint[];
  customersByDay: AnalyticsCustomerDay[];
  ordersByStatus: AnalyticsStatusCount[];
  topProducts: AnalyticsTopProduct[];
}

function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function getAnalyticsReport(
  query: AnalyticsQuery,
): Promise<AnalyticsReport> {
  await connectDB();

  const now = new Date();
  const today = startOfUtcDay(now);
  const start = new Date(today.getTime() - (query.days - 1) * DAY_MS);

  const customerRole = await Role.findOne({ key: USER_ROLES.CUSTOMER })
    .select("_id")
    .lean();
  if (!customerRole) throw new NotFoundError("Customer role");

  const [revenueDayAgg, statusAgg, productAgg, customerDayAgg] =
    await Promise.all([
      // Non-cancelled revenue/orders per UTC day.
      Order.aggregate<{ _id: string; revenue: number; orders: number }>([
        {
          $match: {
            placedAt: { $gte: start },
            status: { $ne: "cancelled" },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$placedAt",
                timezone: "UTC",
              },
            },
            revenue: { $sum: "$total" },
            orders: { $sum: 1 },
          },
        },
      ]),

      // Every status in the window (cancelled included).
      Order.aggregate<{ _id: string; count: number }>([
        { $match: { placedAt: { $gte: start } } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),

      // Best sellers from the item snapshots, cancelled orders excluded.
      Order.aggregate<{
        _id: Types.ObjectId;
        name: string;
        slug: string;
        qty: number;
        revenue: number;
      }>([
        {
          $match: {
            placedAt: { $gte: start },
            status: { $ne: "cancelled" },
          },
        },
        { $unwind: "$items" },
        {
          $group: {
            _id: "$items.product",
            name: { $first: "$items.name" },
            slug: { $first: "$items.slug" },
            qty: { $sum: "$items.qty" },
            revenue: {
              $sum: { $multiply: ["$items.price", "$items.qty"] },
            },
          },
        },
        { $sort: { revenue: -1, qty: -1 } },
        { $limit: TOP_PRODUCTS_LIMIT },
      ]),

      // New customer accounts per UTC day (customer role only).
      User.aggregate<{ _id: string; count: number }>([
        { $match: { role: customerRole._id, createdAt: { $gte: start } } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$createdAt",
                timezone: "UTC",
              },
            },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

  // Zero-fill the day series so charts show honest gaps as zeroes.
  const revenueByDate = new Map(revenueDayAgg.map((row) => [row._id, row]));
  const customersByDate = new Map(customerDayAgg.map((row) => [row._id, row.count]));

  const revenueByDay: AnalyticsDayPoint[] = [];
  const customersByDay: AnalyticsCustomerDay[] = [];

  for (let index = 0; index < query.days; index += 1) {
    const date = ymd(new Date(start.getTime() + index * DAY_MS));
    const revenueRow = revenueByDate.get(date);

    revenueByDay.push({
      date,
      revenue: revenueRow?.revenue ?? 0,
      orders: revenueRow?.orders ?? 0,
    });
    customersByDay.push({ date, count: customersByDate.get(date) ?? 0 });
  }

  const revenue = revenueByDay.reduce((sum, day) => sum + day.revenue, 0);
  const orders = revenueByDay.reduce((sum, day) => sum + day.orders, 0);
  const cancelledOrders =
    statusAgg.find((row) => row._id === "cancelled")?.count ?? 0;
  const newCustomers = customersByDay.reduce((sum, day) => sum + day.count, 0);

  return {
    days: query.days,
    since: start,
    generatedAt: now,
    summary: {
      revenue,
      orders,
      cancelledOrders,
      aov: orders > 0 ? revenue / orders : 0,
      newCustomers,
    },
    revenueByDay,
    customersByDay,
    ordersByStatus: statusAgg.map((row) => ({
      status: row._id,
      count: row.count,
    })),
    topProducts: productAgg.map((row) => ({
      productId: row._id.toString(),
      name: row.name,
      slug: row.slug,
      qty: row.qty,
      revenue: row.revenue,
    })),
  };
}
