/**
 * Courier adapter contract (Phase 7).
 *
 * An adapter knows how to *book* a shipment with one provider and
 * nothing else: status changes are recorded by staff through the
 * admin API, never pushed back from the provider (webhooks are a
 * later phase). Implementations must be honest — a provider that is
 * not integrated reports `isAvailable() === false` instead of
 * pretending to ship.
 */

export interface BookShipmentInput {
  orderNumber: string;
  recipientName: string;
  recipientPhone: string;
  /** Single-line destination (address line 1 + city). */
  address: string;
  /** Amount the courier collects on delivery (0 when prepaid). */
  codAmount: number;
}

export interface BookedShipment {
  /** Provider tracking number, unique across shipments. */
  trackingNumber: string;
}

export interface CourierAdapter {
  /** Stable id used in `SHIPMENT_COURIERS` and stored on shipments. */
  readonly id: string;
  /** Human label for the dashboard select. */
  readonly label: string;
  /** Whether bookings can go through right now (config present, etc.). */
  isAvailable(): boolean;
  /** Books a shipment with the provider. */
  book(input: BookShipmentInput): Promise<BookedShipment>;
  /** Customer-facing tracking URL, when the provider offers one. */
  trackingUrl?(trackingNumber: string): string | undefined;
}
