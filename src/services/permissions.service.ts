import { connectDB } from "@/lib/db";
import { BadRequestError } from "@/lib/errors/api-error";
import { getAllPermissionEntries } from "@/lib/permissions";
import { Permission, type PermissionDoc } from "@/models/Permission";

/**
 * Idempotently syncs the `permissions` collection with the code-defined
 * PERMISSION_CATALOG. Called by the seed script and lazily by services that
 * need the catalog to exist.
 */
export async function ensurePermissionCatalog(): Promise<number> {
  await connectDB();

  const entries = getAllPermissionEntries();

  const operations = entries.map((entry) => ({
    updateOne: {
      filter: { key: entry.key },
      update: {
        $set: {
          module: entry.module,
          action: entry.action,
          key: entry.key,
          description: entry.description,
        },
      },
      upsert: true,
    },
  }));

  await Permission.bulkWrite(operations, { ordered: false });

  return entries.length;
}

/** Full permission catalog, grouped by module for the assignment UI. */
export async function listPermissionCatalog(): Promise<
  Array<{ module: string; action: string; key: string; description?: string }>
> {
  await connectDB();

  const permissions = await Permission.find({})
    .sort({ module: 1, action: 1 })
    .select("module action key description -_id")
    .lean();

  return permissions.map((permission) => ({
    module: permission.module,
    action: permission.action,
    key: permission.key,
    description: permission.description ?? undefined,
  }));
}

/**
 * Validates requested permission keys against the catalog and returns the
 * normalized (deduplicated, sorted) list.
 *
 * @throws BadRequestError when any key is unknown — this is the server-side
 * gate that stops a client from granting itself arbitrary permissions.
 */
export async function validatePermissionKeys(keys: string[]): Promise<string[]> {
  await ensurePermissionCatalog();

  const unique = [...new Set(keys.map((key) => key.trim().toLowerCase()))];

  const existing = await Permission.countDocuments({ key: { $in: unique } });
  if (existing !== unique.length) {
    const catalogKeys = new Set(getAllPermissionEntries().map((entry) => entry.key));
    const unknown = unique.filter((key) => !catalogKeys.has(key));
    throw new BadRequestError("Unknown permission key(s)", { unknown });
  }

  return unique.sort();
}

export type { PermissionDoc };
