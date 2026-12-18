import { connection } from "next/server";

import { APP_NAME } from "@/config/constants";
import { getStoreSettings } from "@/services/settings.service";

/**
 * Store name for the header brand, read from /dashboard/settings.
 *
 * Streams behind the header's <Suspense> (with the static `APP_NAME`
 * fallback in SiteHeader) so the page shell still prerenders without a
 * database connection. A DB failure keeps the default name rather than
 * taking the storefront down.
 */
export async function SiteBrand() {
  await connection();

  let name = APP_NAME;
  try {
    name = (await getStoreSettings()).storeName || APP_NAME;
  } catch {
    name = APP_NAME;
  }

  return (
    <>
      {name}
      <span className="text-primary">.</span>
    </>
  );
}
