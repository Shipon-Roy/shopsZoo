"use client";

import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * Prints the current page (the invoice at `/orders/[n]/invoice`).
 *
 * No PDF library is added — the browser's own print dialog offers
 * "Save as PDF", which is the honest, dependency-free way to hand a
 * customer a downloadable document on the mandatory stack.
 */
export function PrintButton({ label = "Print / save as PDF" }: { label?: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => window.print()}
      className="print:hidden"
    >
      <Printer className="size-4" data-slot="icon" />
      {label}
    </Button>
  );
}
