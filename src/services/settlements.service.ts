import { Types } from "mongoose";

import type { SettlementStatus } from "@/config/constants";
import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@/lib/errors/api-error";
import {
  canTransitionSettlement,
  nextSettlementStatuses,
} from "@/lib/settlements/status";
import type {
  ListSettlementsQuery,
  RemittanceInput,
  VoidSettlementInput,
} from "@/lib/validations/settlement.schema";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import type { PaginationMeta } from "@/types/api";
import { CodSettlement, type CodSettlementSchemaType } from "@/models/CodSettlement";

import { recordActivity } from "./activity-log.service";

/**
 * COD settlement operations (Phase 16 — §7).
 *
 * The lifecycle (`src/lib/settlements/status.ts`) only moves on real
 * events:
 *
 *  - **open**      — created best-effort when a COD shipment is booked
 *                    (`bookShipment`); a failed insert is logged loudly
 *                    and stays visible as `unrecorded` in the COD report
 *                    rather than being silently invented later;
 *  - **collected** — the shipment reached `delivered`, via the staff
 *                    status control *or* a signed provider webhook
 *                    (`settleOnDelivery`, called from both);
 *  - **remitted**  — explicit staff confirmation only (`markRemitted`):
 *                    there is no callback that could prove a payout, so
 *                    the operator's reference *is* the audit trail;
 *  - **void**      — the order was cancelled or returned
 *                    (`voidSettlementOnOrderEnd`), or staff void an
 *                    outstanding row by hand (`voidSettlement`).
 *
 * Every write is conditional on the state it expects: racing a staff
 * click against a webhook, or two moderators against each other, can
 * never double-collect, double-remit or resurrect a terminal row.
 */

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

export interface SettlementHistoryEntry {
  status: SettlementStatus;
  at: Date;
  byName?: string;
  note?: string;
}

export interface SettlementView {
  id: string;
  order: string;
  orderNumber: string;
  shipment?: string;
  amount: number;
  status: SettlementStatus;
  collectedAt?: Date;
  remittedAt?: Date;
  remittedReference?: string;
  voidReason?: string;
  history: SettlementHistoryEntry[];
  updatedAt: Date;
}

function toView(doc: CodSettlementSchemaType): SettlementView {
  return {
    id: doc._id.toString(),
    order: doc.order.toString(),
    orderNumber: doc.orderNumber,
    ...(doc.shipment ? { shipment: doc.shipment.toString() } : {}),
    amount: doc.amount,
    status: doc.status,
    ...(doc.collectedAt ? { collectedAt: doc.collectedAt } : {}),
    ...(doc.remittedAt ? { remittedAt: doc.remittedAt } : {}),
    ...(doc.remittedReference
      ? { remittedReference: doc.remittedReference }
      : {}),
    ...(doc.voidReason ? { voidReason: doc.voidReason } : {}),
    history: doc.history.map((entry) => ({
      status: entry.status,
      at: entry.at,
      ...(entry.byName ? { byName: entry.byName } : {}),
      ...(entry.note ? { note: entry.note } : {}),
    })),
    updatedAt: doc.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Delivery collection                                                 */
/* ------------------------------------------------------------------ */

export interface SettleOnDeliveryInput {
  orderId: string;
  shipmentId: string;
  /** Staff display name, or `"http webhook"` when a provider reported it. */
  byName: string;
  /** Staff user id when the transition came from the dashboard. */
  by?: string;
  /** When the delivery happened (defaults to now). */
  at?: Date;
  note?: string;
}

/**
 * Marks the order's open settlement `collected` because its shipment
 * was delivered.
 *
 * Best-effort by design: the delivery itself already happened and must
 * not be rolled back because a settlement write failed — the row stays
 * `open` (still owed) and the COD report shows the discrepancy instead
 * of hiding it. No settlement row at all (a prepaid order, or a COD
 * booking whose best-effort open failed) is a normal no-op.
 */
export async function settleOnDelivery(
  input: SettleOnDeliveryInput,
): Promise<void> {
  try {
    await connectDB();

    const at = input.at ?? new Date();
    await CodSettlement.updateOne(
      // Conditional: only an *open* row collects — a remitted or void
      // row is terminal and a duplicate delivery event cannot reopen it.
      { order: input.orderId, status: "open" },
      {
        $set: {
          status: "collected",
          collectedAt: at,
          shipment: input.shipmentId,
        },
        $push: {
          history: {
            status: "collected",
            at,
            ...(input.by ? { by: input.by } : {}),
            byName: input.byName,
            ...(input.note ? { note: input.note } : {}),
          },
        },
      },
    );
  } catch (error) {
    console.error(
      "[settlements] Failed to mark COD settlement collected:",
      error instanceof Error ? error.message : error,
    );
  }
}

/* ------------------------------------------------------------------ */
/* Order end (cancel / return)                                         */
/* ------------------------------------------------------------------ */

export interface VoidOnOrderEndInput {
  orderId: string;
  orderNumber: string;
  /** Why the order ended — becomes the settlement's `voidReason`. */
  reason: string;
  byName: string;
  by?: string;
}

/**
 * Voids the settlement of an order that was cancelled or returned —
 * there is nothing left for the courier to collect or remit.
 *
 * Called right after the order transition (and its restock) succeeds.
 * Best-effort with a loud log, like every settlement side effect: the
 * order move is history and must not be rolled back; an un-voided row
 * stays visible in the list for staff to void by hand.
 */
export async function voidSettlementOnOrderEnd(
  input: VoidOnOrderEndInput,
): Promise<void> {
  try {
    await connectDB();

    const at = new Date();
    await CodSettlement.updateOne(
      // `remitted` is terminal — real money already moved and is never
      // undone by an order-status change.
      { order: input.orderId, status: { $in: ["open", "collected"] } },
      {
        $set: { status: "void", voidReason: input.reason },
        $push: {
          history: {
            status: "void",
            at,
            ...(input.by ? { by: input.by } : {}),
            byName: input.byName,
            note: input.reason,
          },
        },
      },
    );
  } catch (error) {
    console.error(
      "[settlements] Failed to void settlement:",
      error instanceof Error ? error.message : error,
    );
  }
}

/* ------------------------------------------------------------------ */
/* Staff actions                                                       */
/* ------------------------------------------------------------------ */

/**
 * Confirms the courier paid out: `collected → remitted`.
 *
 * @throws NotFoundError for an unknown id, BadRequestError when the
 *         row is not `collected` (with the legal next states),
 *         ConflictError when a concurrent update won the race.
 */
export async function markRemitted(
  settlementId: string,
  input: RemittanceInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<SettlementView> {
  await connectDB();

  const settlement = await CodSettlement.findById(settlementId).lean();
  if (!settlement) throw new NotFoundError("Settlement");

  if (!canTransitionSettlement(settlement.status, "remitted")) {
    throw new BadRequestError(
      `Cannot mark a "${settlement.status}" settlement as remitted`,
      { allowed: nextSettlementStatuses(settlement.status) },
    );
  }

  const now = new Date();
  const updated = await CodSettlement.findOneAndUpdate(
    // Conditional on the state we read — two moderators clicking at
    // once can never both confirm the same payout.
    { _id: settlementId, status: "collected" },
    {
      $set: {
        status: "remitted",
        remittedAt: now,
        remittedReference: input.reference,
        remittedBy: new Types.ObjectId(actor.id),
      },
      $push: {
        history: {
          status: "remitted",
          at: now,
          by: new Types.ObjectId(actor.id),
          byName: actor.name,
          note: `Reference: ${input.reference}`,
        },
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new ConflictError(
      "The settlement changed while you were updating it — reload and try again",
    );
  }

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "remitted",
    module: "courier",
    targetId: settlementId,
    targetModel: "CodSettlement",
    description: `Settlement ${settlement.orderNumber} marked remitted (${input.reference})`,
    metadata: {
      orderNumber: settlement.orderNumber,
      amount: settlement.amount,
      reference: input.reference,
    },
    ...meta,
  });

  return toView(updated as unknown as CodSettlementSchemaType);
}

/**
 * Voids an outstanding settlement by hand: `open|collected → void`
 * (a terminal row refuses with 400 + the legal next states).
 *
 * @throws NotFoundError / BadRequestError / ConflictError — see
 *         `markRemitted` for the same pattern.
 */
export async function voidSettlement(
  settlementId: string,
  input: VoidSettlementInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<SettlementView> {
  await connectDB();

  const settlement = await CodSettlement.findById(settlementId).lean();
  if (!settlement) throw new NotFoundError("Settlement");

  if (!canTransitionSettlement(settlement.status, "void")) {
    throw new BadRequestError(
      `Cannot void a "${settlement.status}" settlement`,
      { allowed: nextSettlementStatuses(settlement.status) },
    );
  }

  const now = new Date();
  const updated = await CodSettlement.findOneAndUpdate(
    { _id: settlementId, status: settlement.status },
    {
      $set: { status: "void", voidReason: input.reason },
      $push: {
        history: {
          status: "void",
          at: now,
          by: new Types.ObjectId(actor.id),
          byName: actor.name,
          note: input.reason,
        },
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new ConflictError(
      "The settlement changed while you were updating it — reload and try again",
    );
  }

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "voided",
    module: "courier",
    targetId: settlementId,
    targetModel: "CodSettlement",
    description: `Settlement ${settlement.orderNumber} voided: ${input.reason}`,
    metadata: {
      orderNumber: settlement.orderNumber,
      amount: settlement.amount,
      reason: input.reason,
    },
    ...meta,
  });

  return toView(updated as unknown as CodSettlementSchemaType);
}

/* ------------------------------------------------------------------ */
/* Admin list                                                          */
/* ------------------------------------------------------------------ */

export interface SettlementListResult {
  items: SettlementView[];
  meta: PaginationMeta;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Paginated settlement list (`courier:view`), most recently touched
 * first — the rows staff act on are the ones that just changed state.
 * `q` searches the order number.
 */
export async function listSettlements(
  query: ListSettlementsQuery,
): Promise<SettlementListResult> {
  await connectDB();

  const filter: Record<string, unknown> = {};
  if (query.status !== "all") filter.status = query.status;
  if (query.q) {
    filter.orderNumber = new RegExp(escapeRegExp(query.q), "i");
  }

  const [docs, total] = await Promise.all([
    CodSettlement.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    CodSettlement.countDocuments(filter),
  ]);

  return {
    items: (docs as unknown as CodSettlementSchemaType[]).map(toView),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}
