"use client";

import { Loader2, LogOut } from "lucide-react";
import { signOut } from "next-auth/react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

export function SignOutButton() {
  const [pending, setPending] = useState(false);

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        await signOut({ callbackUrl: "/login" });
      }}
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" data-slot="icon" />
      ) : (
        <LogOut className="size-4" data-slot="icon" />
      )}
      Sign out
    </Button>
  );
}
