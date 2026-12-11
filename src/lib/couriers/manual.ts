import { randomBytes } from "node:crypto";

import type { BookedShipment, CourierAdapter } from "./types";

/**
 * In-house delivery — the Phase 7 default adapter.
 *
 * No external API and no network call: the store delivers with its
 * own riders/courier, so "booking" only records the shipment locally
 * and mints a tracking number (`SZ-` + 16 hex chars, 64 bits of
 * entropy — the unique index is the backstop). Staff advance the
 * status by hand through the admin API; there is nothing to poll.
 */
export const manualCourier: CourierAdapter = {
  id: "manual",
  label: "In-house delivery",

  isAvailable(): boolean {
    return true;
  },

  async book(): Promise<BookedShipment> {
    return { trackingNumber: `SZ-${randomBytes(8).toString("hex")}` };
  },
};
