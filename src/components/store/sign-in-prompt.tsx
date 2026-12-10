import Link from "next/link";
import { LogIn } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * "Sign in to …" panel for pages that require an account (wishlist,
 * orders, checkout). The `next` target is passed through
 * `sanitizeNextPath` on the login page, so any internal path is safe.
 */
export function SignInPrompt({
  title,
  next,
  description,
}: {
  title: string;
  next: string;
  description?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed px-6 py-16 text-center">
      <LogIn className="size-10 text-muted-foreground" aria-hidden="true" />
      <div className="space-y-1">
        <p className="text-lg font-semibold">Sign in to see {title}</p>
        <p className="text-sm text-muted-foreground">
          {description ?? "Use your existing account, or create one in a minute."}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild>
          <Link href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/register">Create account</Link>
        </Button>
      </div>
    </div>
  );
}
