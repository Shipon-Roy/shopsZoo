import { connection } from "next/server";

import { getStoreSettings } from "@/services/settings.service";

/**
 * Optional announcement strip above the storefront header, edited at
 * /dashboard/settings. Renders nothing until staff set a message; a DB
 * failure also renders nothing so the shell never breaks.
 */
export async function StoreAnnouncement() {
  await connection();

  let announcement = "";
  try {
    announcement = (await getStoreSettings()).announcement.trim();
  } catch {
    announcement = "";
  }

  if (!announcement) return null;

  return (
    <div
      role="status"
      className="bg-primary px-4 py-1.5 text-center text-xs font-medium text-primary-foreground"
    >
      {announcement}
    </div>
  );
}
