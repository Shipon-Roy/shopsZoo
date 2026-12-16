import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { NotFoundError } from "@/lib/errors/api-error";
import { listCouriers, hasCourier } from "@/lib/couriers";
import { CourierProvider } from "@/models/CourierProvider";

import { recordActivity } from "./activity-log.service";

/**
 * Courier provider state (Phase 16 — §7).
 *
 * Availability is two independent gates and both must pass before a
 * booking can happen:
 *
 *  - **code/env** — the adapter's `isAvailable()` (for `http`: the
 *    `COURIER_*` credentials exist; `manual` is always available);
 *  - **data** — the `courier_providers` document's `enabled` flag,
 *    defaulting to *enabled* when no document exists, so adding a
 *    registry key never requires a migration to become bookable.
 *
 * Nothing here touches secrets: the collection stores the flag and
 * the label only.
 */

export interface ProviderState {
  key: string;
  label: string;
  /** Adapter accepts bookings right now (env/code gate). */
  available: boolean;
  /** Staff switch from `courier_providers` (default true). */
  enabled: boolean;
  /** `available && enabled` — what the booking form may submit. */
  bookable: boolean;
}

/** Every registered provider with both gates resolved. */
export async function getProviderStates(): Promise<ProviderState[]> {
  await connectDB();

  const adapters = listCouriers();
  const docs = await CourierProvider.find({
    key: { $in: adapters.map((adapter) => adapter.id) },
  })
    .select("key enabled")
    .lean();

  const enabledByKey = new Map(docs.map((doc) => [doc.key, doc.enabled]));

  return adapters.map((adapter) => {
    const available = adapter.isAvailable();
    const enabled = enabledByKey.get(adapter.id) ?? true;
    return {
      key: adapter.id,
      label: adapter.label,
      available,
      enabled,
      bookable: available && enabled,
    };
  });
}

/**
 * Whether staff may book this provider right now (default true when
 * no document exists). @throws BadRequestError for an unknown key.
 */
export async function isProviderEnabled(key: string): Promise<boolean> {
  if (!hasCourier(key)) {
    throw new NotFoundError("Courier provider");
  }
  await connectDB();

  const doc = await CourierProvider.findOne({ key }).select("enabled").lean();
  return doc?.enabled ?? true;
}

/** Flips the staff switch for one provider and records the change. */
export async function setProviderEnabled(
  key: string,
  enabled: boolean,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<ProviderState> {
  await connectDB();

  const adapter = listCouriers().find((candidate) => candidate.id === key);
  if (!adapter) throw new NotFoundError("Courier provider");

  const doc = await CourierProvider.findOneAndUpdate(
    { key },
    {
      $set: { enabled },
      $setOnInsert: { key, label: adapter.label },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  ).lean();

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: enabled ? "provider_enabled" : "provider_disabled",
    module: "courier",
    targetId: key,
    targetModel: "CourierProvider",
    description: `Courier provider ${adapter.label} ${enabled ? "enabled" : "disabled"}`,
    metadata: { key, enabled },
    ...meta,
  });

  const available = adapter.isAvailable();
  return {
    key,
    label: adapter.label,
    available,
    enabled: doc?.enabled ?? enabled,
    bookable: available && (doc?.enabled ?? enabled),
  };
}
