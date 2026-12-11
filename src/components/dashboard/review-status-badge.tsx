import { Badge } from "@/components/ui/badge";
import type { ReviewStatus } from "@/config/constants";
import { cn } from "@/lib/utils";

const STYLES: Record<ReviewStatus, string> = {
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  approved: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400",
  rejected: "bg-destructive/10 text-destructive",
};

/** Moderation state pill for the dashboard queue and detail page. */
export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  return (
    <Badge variant="outline" className={cn(STYLES[status])}>
      {status[0].toUpperCase() + status.slice(1)}
    </Badge>
  );
}
