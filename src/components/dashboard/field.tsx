import type { ReactNode } from "react";

import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface FieldProps {
  label: string;
  /** Id of the control this label describes (needed for a11y). */
  htmlFor?: string;
  /** Validation message — takes precedence over `hint`. */
  error?: string;
  /** Helper text shown when there is no error. */
  hint?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Label + control + message stack used by every dashboard form.
 *
 * Keeps the error/hint slot consistent (and screen-reader announced via
 * `role="alert"`) so forms don't each reinvent it.
 */
export function Field({ label, htmlFor, error, hint, children, className }: FieldProps) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}
