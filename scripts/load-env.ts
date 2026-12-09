import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Minimal `.env.local` loader for standalone scripts (seeding, maintenance).
 *
 * Next.js loads `.env*` for app code, but plain `tsx`/`node` scripts do not,
 * so this parses the file into `process.env` without adding a dependency.
 * Existing process.env values always win.
 */
export function loadLocalEnv(filename = ".env.local"): void {
  const file = resolve(process.cwd(), filename);

  if (!existsSync(file)) return;

  const content = readFileSync(file, "utf8");

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const separator = line.indexOf("=");
    if (separator === -1) continue;

    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}
