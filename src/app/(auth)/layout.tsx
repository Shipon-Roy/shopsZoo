import Link from "next/link";
import type { ReactNode } from "react";

import { APP_NAME } from "@/config/constants";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/40 px-4 py-12">
      <Link
        href="/"
        className="mb-8 flex items-center gap-2 text-xl font-bold tracking-tight text-foreground"
      >
        <span className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-black text-primary-foreground">
          SZ
        </span>
        {APP_NAME}
      </Link>

      <div className="w-full max-w-md">{children}</div>

      <p className="mt-6 text-center text-xs text-muted-foreground">
        {APP_NAME}. All rights reserved.
      </p>
    </div>
  );
}
