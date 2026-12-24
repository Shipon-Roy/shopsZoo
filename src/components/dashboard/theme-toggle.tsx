"use client";

import { Moon, Sun, type LucideIcon } from "lucide-react";

import { useDashboardTheme } from "@/components/dashboard/theme-provider";
import type { DashboardTheme } from "@/lib/dashboard-theme";
import { cn } from "@/lib/utils";

const OPTIONS: {
  value: DashboardTheme;
  label: string;
  icon: LucideIcon;
}[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

interface DashboardThemeToggleProps {
  /** Icon-only buttons for narrow bars (labels remain screen-reader-only). */
  compact?: boolean;
  className?: string;
}

/**
 * Two-state light/dark switch for the dashboard shell.
 *
 * Rendered in the desktop sidebar and the mobile header. Both instances
 * read the same provider, so they stay in sync (and `aria-pressed` tells
 * assistive tech which theme is active).
 */
export function DashboardThemeToggle({
  compact = false,
  className,
}: DashboardThemeToggleProps) {
  const { theme, setTheme } = useDashboardTheme();

  return (
    <div
      role="group"
      aria-label="Color theme"
      className={cn(
        "inline-flex items-center gap-0.5 rounded-lg border border-border bg-background p-0.5",
        className,
      )}
    >
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => setTheme(value)}
            aria-pressed={active}
            title={`${label} mode`}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              compact ? "size-7" : "h-7 flex-1 px-2",
              active
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className={compact ? "sr-only" : undefined}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
