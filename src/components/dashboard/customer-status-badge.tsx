import { Badge } from "@/components/ui/badge";

/**
 * Active / Blocked chip for customer rows and the detail header.
 * Tones match the order status badge conventions (soft background +
 * readable foreground in both light and dark themes).
 */
export function CustomerStatusBadge({ isBlocked }: { isBlocked: boolean }) {
  if (isBlocked) {
    return (
      <Badge variant="destructive" data-status="blocked">
        Blocked
      </Badge>
    );
  }

  return (
    <Badge
      className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
      data-status="active"
    >
      Active
    </Badge>
  );
}
