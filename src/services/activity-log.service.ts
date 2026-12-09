import type { UserRole } from "@/lib/auth/types";
import { connectDB } from "@/lib/db";
import { ActivityLog } from "@/models/ActivityLog";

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
