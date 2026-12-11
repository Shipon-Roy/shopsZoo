import type { QueryFilter } from "mongoose";

import type { UserRole } from "@/lib/auth/types";
import { connectDB } from "@/lib/db";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import type { PaginationMeta } from "@/types/api";
import { ActivityLog, type ActivityLogDoc } from "@/models/ActivityLog";
import { User } from "@/models/User";
import type { ListActivityLogsQuery } from "@/lib/validations/activity-log.schema";

export interface RecordActivityInput {
  /** Id of the user who performed the action. */
  actor: string;
  actorRole: UserRole | string;
  /** Verb: `created`, `updated`, `deleted`, `status_changed`, ... */
  action: string;
  /** Module: `products`, `orders`, `moderators`, ... */
  module: string;
  targetId?: string;
  targetModel?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
  userAgent?: string;
}

/**
 * Appends a row to `activity_logs`.
 *
 * Never throws: a failed audit write must not roll back or break the
 * business operation it describes. Failures are logged server-side instead.
 */
export async function recordActivity(input: RecordActivityInput): Promise<void> {
  try {
    await connectDB();

    await ActivityLog.create({
      actor: input.actor,
      actorRole: input.actorRole,
      action: input.action,
      module: input.module,
      targetId: input.targetId,
      targetModel: input.targetModel,
      description: input.description,
      metadata: input.metadata,
      ip: input.ip,
      userAgent: input.userAgent,
    });
  } catch (error) {
    console.error(
      "[activity-log] Failed to record activity:",
      error instanceof Error ? error.message : error,
    );
  }
}

/* ------------------------------------------------------------------ */
/* Reads (Phase 8)                                                     */
/* ------------------------------------------------------------------ */

export interface ActivityLogActor {
  id: string;
  name: string;
  email: string;
}

export interface ActivityLogRow {
  id: string;
  /** `null` when the account that acted has since been deleted. */
  actor: ActivityLogActor | null;
  actorRole: string;
  action: string;
  module: string;
  targetId?: string;
  targetModel?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
  createdAt: Date;
}

export interface ActivityLogListResult {
  items: ActivityLogRow[];
  meta: PaginationMeta;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toRow(doc: ActivityLogDoc): ActivityLogRow {
  // InferSchemaType omits `_id`, but every document has it at runtime.
  const id = (doc as unknown as { _id: { toString(): string } })._id.toString();
  // With `populate("actor", "name email")` the actor field holds the
  // resolved user (or null for a deleted account) at runtime, while the
  // inferred type still says ObjectId — narrow it defensively.
  const raw = doc.actor as unknown;
  const populated =
    raw && typeof raw === "object" && "email" in raw
      ? (raw as { _id: { toString(): string }; name: string; email: string })
      : null;

  return {
    id,
    actor: populated
      ? { id: populated._id.toString(), name: populated.name, email: populated.email }
      : null,
    actorRole: doc.actorRole,
    action: doc.action,
    module: doc.module,
    ...(doc.targetId ? { targetId: doc.targetId } : {}),
    ...(doc.targetModel ? { targetModel: doc.targetModel } : {}),
    ...(doc.description ? { description: doc.description } : {}),
    ...(doc.metadata ? { metadata: doc.metadata as Record<string, unknown> } : {}),
    ...(doc.ip ? { ip: doc.ip } : {}),
    createdAt: doc.createdAt,
  };
}

/**
 * Paginated audit trail, newest first.
 *
 * `q` matches the description, the polymorphic target id **or** the
 * acting user's name/email (resolved in a first query, since a single
 * `$or` cannot span collections). `module`/`action` are exact matches,
 * `from`/`to` are inclusive UTC calendar days. Rows never leak into a
 * different permission scope — the route demands `activity_logs:view`.
 */
export async function listActivityLogs(
  query: ListActivityLogsQuery,
): Promise<ActivityLogListResult> {
  await connectDB();

  const filter: QueryFilter<ActivityLogDoc> = {};

  if (query.module) filter.module = query.module;
  if (query.action) filter.action = query.action;

  if (query.from || query.to) {
    const range: { $gte?: Date; $lt?: Date } = {};
    if (query.from) range.$gte = new Date(`${query.from}T00:00:00.000Z`);
    if (query.to) {
      // Inclusive end day: everything before the *next* midnight.
      range.$lt = new Date(
        new Date(`${query.to}T00:00:00.000Z`).getTime() + 86_400_000,
      );
    }
    filter.createdAt = range;
  }

  if (query.q) {
    const pattern = new RegExp(escapeRegExp(query.q), "i");
    const actors = await User.find({ $or: [{ name: pattern }, { email: pattern }] })
      .select("_id")
      .lean();

    filter.$or = [
      { description: pattern },
      { targetId: pattern },
      ...(actors.length > 0 ? [{ actor: { $in: actors.map((a) => a._id) } }] : []),
    ];
  }

  const [docs, total] = await Promise.all([
    ActivityLog.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .populate("actor", "name email")
      .lean(),
    ActivityLog.countDocuments(filter),
  ]);

  return {
    items: docs.map((doc) => toRow(doc as unknown as ActivityLogDoc)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}
