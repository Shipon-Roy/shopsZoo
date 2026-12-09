/**
 * Seeds the platform foundation:
 *   1. base roles (super_admin / moderator / customer)
 *   2. the permission catalog
 *   3. the Super Admin account
 *
 * Idempotent — safe to re-run; an existing Super Admin keeps its account and
 * is only re-linked to the super_admin role.
 *
 * Usage:  npm run seed:admin
 * Requires MONGODB_URI + NEXTAUTH_SECRET (from .env.local) and:
 *   SUPER_ADMIN_EMAIL     e.g. admin@shopszoo.com
 *   SUPER_ADMIN_PASSWORD  at least 8 chars, with a letter and a number
 *   SUPER_ADMIN_NAME      e.g. "ShopsZoo Admin"
 *
 * NOTE: `loadLocalEnv()` runs before `main()`. Imported modules only read the
 * environment lazily (at call time), so loading after the imports is safe.
 */
import { loadLocalEnv } from "./load-env";

import { USER_ROLES } from "../src/lib/auth/types";
import { connectDB } from "../src/lib/db/connection";
import { Role } from "../src/models/Role";
import { User } from "../src/models/User";
import { hashPassword } from "../src/services/auth.service";
import { ensurePermissionCatalog } from "../src/services/permissions.service";
import { ensureBaseRoles } from "../src/services/roles.service";

loadLocalEnv();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(
      `\n✖ Missing ${name}.\n` +
        `  Add it to .env.local (see .env.example) and re-run:\n` +
        `    npm run seed:admin\n`,
    );
    process.exit(1);
  }
  return value;
}

async function main(): Promise<void> {
  const email = requireEnv("SUPER_ADMIN_EMAIL").trim().toLowerCase();
  const password = requireEnv("SUPER_ADMIN_PASSWORD");
  const name = (process.env.SUPER_ADMIN_NAME ?? "ShopsZoo Admin").trim();

  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    console.error(
      "\n✖ SUPER_ADMIN_PASSWORD must be at least 8 characters and contain a letter and a number.\n",
    );
    process.exit(1);
  }

  console.log("→ Connecting to MongoDB…");
  await connectDB();

  console.log("→ Ensuring base roles…");
  const roles = await ensureBaseRoles();
  const superAdminRoleId = roles.get(USER_ROLES.SUPER_ADMIN);
  if (!superAdminRoleId) throw new Error("super_admin role missing after seed");

  console.log("→ Syncing permission catalog…");
  const permissionCount = await ensurePermissionCatalog();
  console.log(`  ${permissionCount} permissions available`);

  console.log(`→ Ensuring Super Admin <${email}>…`);
  const passwordHash = await hashPassword(password);

  const existing = await User.findOne({ email });

  if (existing) {
    existing.name = name;
    existing.password = passwordHash;
    existing.role = superAdminRoleId;
    existing.permissions = [];
    existing.isBlocked = false;
    await existing.save();
    console.log("  Updated the existing Super Admin account (password rotated).");
  } else {
    await User.create({
      name,
      email,
      password: passwordHash,
      role: superAdminRoleId,
      permissions: [],
      isBlocked: false,
    });
    console.log("  Created the Super Admin account.");
  }

  const superAdminCount = await User.countDocuments({ role: superAdminRoleId });
  const roleKeys = (await Role.find({}).select("key").lean()).map((r) => r.key);

  console.log("\n✔ Seed complete");
  console.log(`  roles:        ${roleKeys.join(", ")}`);
  console.log(`  permissions:  ${permissionCount}`);
  console.log(`  super admins: ${superAdminCount}`);
  console.log(`  sign in at:   ${process.env.NEXTAUTH_URL ?? "http://localhost:3000"}/login\n`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("\n✖ Seed failed:", error instanceof Error ? error.message : error, "\n");
    process.exit(1);
  });
