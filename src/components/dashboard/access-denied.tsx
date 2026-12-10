import { ShieldAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { PermissionAction, PermissionModule } from "@/lib/permissions";

/**
 * Rendered by a dashboard page when the signed-in moderator does not hold
 * `module:action`. The sidebar already hides the link, so this only appears
 * when someone deep-links a URL they were never granted — the API would
 * answer 403 to the same request, this is just the human-readable version.
 */
export function AccessDenied({
  module,
  action,
}: {
  module: PermissionModule;
  action?: PermissionAction;
}) {
  return (
    <Card className="max-w-lg">
      <CardHeader>
        <span className="mb-2 flex size-9 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
          <ShieldAlert className="size-5" data-slot="icon" />
        </span>
        <CardTitle className="text-base">You don&apos;t have access to this area</CardTitle>
        <CardDescription>
          Your account is missing the permission required to view this page. Ask
          the Super Admin to grant it if you need it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Badge variant="outline">{action ? `${module}:${action}` : module}</Badge>
      </CardContent>
    </Card>
  );
}
