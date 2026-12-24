import type { CSSProperties } from "react";

/**
 * Theme-aware Recharts tooltip styling.
 *
 * Recharts' built-in tooltip box is hard-coded white. These styles point it
 * at the same design tokens as cards and popovers so it stays readable when
 * the dashboard is switched to dark mode (and matches light mode too).
 */
export const CHART_TOOLTIP_CONTENT_STYLE: CSSProperties = {
  backgroundColor: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: "8px",
  boxShadow: "0 8px 24px rgb(0 0 0 / 0.12)",
  color: "var(--popover-foreground)",
  fontSize: "12px",
};

export const CHART_TOOLTIP_LABEL_STYLE: CSSProperties = {
  color: "var(--muted-foreground)",
};

export const CHART_TOOLTIP_ITEM_STYLE: CSSProperties = {
  color: "var(--popover-foreground)",
};

/** Spread onto every dashboard `<Tooltip {...CHART_TOOLTIP_PROPS} />`. */
export const CHART_TOOLTIP_PROPS = {
  contentStyle: CHART_TOOLTIP_CONTENT_STYLE,
  labelStyle: CHART_TOOLTIP_LABEL_STYLE,
  itemStyle: CHART_TOOLTIP_ITEM_STYLE,
} as const;
