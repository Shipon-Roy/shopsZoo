import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { AnalyticsCharts } from "@/components/dashboard/analytics-charts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { checkModuleAccess } from "@/lib/auth/guards";
import { formatPrice } from "@/lib/utils/format";
import { flattenSearchParams } from "@/lib/utils/query";
import {
  ANALYTICS_RANGES,
  parseAnalyticsQuery,
} from "@/lib/validations/analytics.schema";
import { getAnalyticsReport } from "@/services/analytics.service";

export const metadata = { title: "Analytics" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * `/dashboard/analytics` — KPI cards plus four charts, every number a
 * live aggregate over real orders and users (see analytics.service for
 * the aggregation conventions). Reading needs `analytics:view`; the
 * range switcher re-requests the page with `?days=7|30|90`.
 */
export default function AnalyticsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Crunching numbers…</p>}>
      <AnalyticsDashboard searchParams={searchParams} />
    </Suspense>
  );
}

async function AnalyticsDashboard({ searchParams }: PageProps) {
  const access = await checkModuleAccess("analytics", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="analytics" action="view" />;
  }

  const query = parseAnalyticsQuery(flattenSearchParams(await searchParams));
  const report = await getAnalyticsReport(query);

  const kpis = [
    {
      label: "Revenue",
      value: formatPrice(report.summary.revenue),
      note: "Cancelled orders excluded",
    },
    {
      label: "Orders",
      value: String(report.summary.orders),
      note: `${report.summary.cancelledOrders} cancelled in this window`,
    },
    {
      label: "Average order value",
      value: report.summary.orders > 0 ? formatPrice(report.summary.aov) : "—",
      note: "Revenue ÷ orders",
    },
    {
      label: "New customers",
      value: String(report.summary.newCustomers),
      note: "Registered in this window",
    },
  ];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Analytics</h1>
          <p className="text-sm text-muted-foreground">
            Last {report.days} days · since{" "}
            {report.since.toLocaleDateString("en-GB")} · generated at{" "}
            {report.generatedAt.toLocaleString("en-GB")}.
          </p>
        </div>

        <div className="flex gap-1" role="group" aria-label="Date range">
          {ANALYTICS_RANGES.map((days) => (
            <Button
              key={days}
              asChild
              size="sm"
              variant={days === report.days ? "default" : "outline"}
            >
              <Link href={`/dashboard/analytics?days=${days}`}>{days}d</Link>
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

      <AnalyticsCharts report={report} />

      <p className="text-xs text-muted-foreground">
        All figures are computed live from the order and user collections —
        nothing here is cached, sampled or estimated.
      </p>
    </div>
  );
}
