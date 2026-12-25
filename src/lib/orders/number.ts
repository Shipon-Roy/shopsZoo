import { STORE_SETTINGS_DEFAULTS } from "@/config/constants";

/** Zero-padding width of the numeric part of an order number. */
export const ORDER_NUMBER_SEQUENCE_PAD = 6;

/**
 * Formats an order number from the configured prefix and the global
 * sequence counter, e.g. `SZ` + `1` → `SZ-000001`. A blank prefix falls
 * back to the default so a hand-edited settings row can never produce
 * `-000001`.
 */
export function formatOrderNumber(prefix: string, sequence: number): string {
  const normalized = prefix.trim().toUpperCase() || STORE_SETTINGS_DEFAULTS.orderPrefix;
  return `${normalized}-${String(sequence).padStart(ORDER_NUMBER_SEQUENCE_PAD, "0")}`;
}
