import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import {
  CategoryRevenueChart,
  CodSettlementCard,
  CourierPerformanceChart,
  SalesChart,
} from "@/components/dashboard/reports-charts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { checkModuleAccess } from "@/lib/auth/guards";
import { formatPrice } from "@/lib/utils/format";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseSalesReportQuery, REPORT_PERIODS } from "@/lib/validations/reports.schema";
import {
  getCodSettlementReport,
  getCourierPerformance,
  getRevenueByCategory,
  getSalesReport,
} from "@/services/reports.service";

export const metadata = { title: "Reports" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const PERIOD_LABELS: Record<string, string> = {
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

/**
 * `/dashboard/reports` — the four §13 reports: sales time-series,
 * revenue by category, courier performance and COD settlement. Every
 * number is a live aggregate over the real order/shipment collections
 * (see reports.service for the conventions). Reading needs
 * `analytics:view`; `?period=weekly|monthly|yearly` picks the bucket
 * granularity.
 */
export default function ReportsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Crunching numbers…</p>}>
      <ReportsDashboard searchParams={searchParams} />
    </Suspense>
  );
}

async function ReportsDashboard({ searchParams }: PageProps) {
  const access = await checkModuleAccess("analytics", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="analytics" action="view" />;
  }

  const query = parseSalesReportQuery(flattenSearchParams(await searchParams));
  const [sales, byCategory, couriers, cod] = await Promise.all([
    getSalesReport(query),
    getRevenueByCategory(),
    getCourierPerformance(),
    getCodSettlementReport(),
  ]);

  const kpis = [
    {
      label: "Revenue",
      value: formatPrice(sales.summary.revenue),
      note: "Cancelled orders excluded",
    },
    {
      label: "Orders",
      value: String(sales.summary.orders),
      note: `${sales.summary.cancelledOrders} cancelled in this window`,
    },
    {
      label: "Average order value",
      value: sales.summary.orders > 0 ? formatPrice(sales.summary.aov) : "—",
      note: "Revenue ÷ orders",
    },
    {
      label: "Discount given",
      value: formatPrice(sales.summary.discount),
      note: "Coupon discount on non-cancelled orders",
    },
  ];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Reports</h1>
          <p className="text-sm text-muted-foreground">
            {PERIOD_LABELS[sales.period]} buckets · {sales.since.toLocaleDateString("en-GB")} →{" "}
            {sales.until.toLocaleDateString("en-GB")} · generated at{" "}
            {sales.generatedAt.toLocaleString("en-GB")}.
          </p>
        </div>

        <div className="flex gap-1" role="group" aria-label="Bucket period">
          {REPORT_PERIODS.map((period) => (
            <Button
              key={period}
              asChild
              size="sm"
              variant={period === sales.period ? "default" : "outline"}
            >
              <Link href={`/dashboard/reports?period=${period}`}>
                {PERIOD_LABELS[period]}
              </Link>
            </Button>
          ))}
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <Card key={kpi.label}>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">{kpi.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{kpi.value}</p>
              <p className="mt-1 text-xs text-muted-foreground">{kpi.note}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="lg:col-span-2">
          <SalesChart report={sales} />
        </div>
        <CategoryRevenueChart report={byCategory} />
        <CodSettlementCard report={cod} />
        <div className="lg:col-span-2">
          <CourierPerformanceChart report={couriers} />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        All figures are computed live from the order and shipment collections — nothing here
        is cached, sampled or estimated. Settlement records arrive with the real courier
        provider (Phase 16).
      </p>
    </div>
  );
}
