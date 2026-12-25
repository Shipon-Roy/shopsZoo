import Link from "next/link";
import { connection } from "next/server";

import {
  APP_NAME,
  STORE_SETTINGS_DEFAULTS,
} from "@/config/constants";
import { isHttpUrl } from "@/lib/utils/url";
import { getStoreSettings, type StoreSettingsDTO } from "@/services/settings.service";

// Evaluated once at build time — a stable value during prerendering (same
// convention as the pre-settings footer).
const COPYRIGHT_YEAR = new Date().getFullYear();

const SOCIAL_LINKS = [
  { label: "Facebook", key: "facebookUrl" },
  { label: "Instagram", key: "instagramUrl" },
  { label: "X", key: "twitterUrl" },
  { label: "YouTube", key: "youtubeUrl" },
] as const;

function FooterContent({ settings }: { settings: StoreSettingsDTO }) {
  const storeName = settings.storeName || APP_NAME;
  const socialLinks: { label: string; href: string }[] = [];
  for (const { label, key } of SOCIAL_LINKS) {
    const href = settings[key];
    if (href.length > 0 && isHttpUrl(href)) {
      socialLinks.push({ label, href });
    }
  }

  return (
    <footer className="mt-16 border-t bg-muted/40 print:hidden">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <p className="text-lg font-extrabold tracking-tight">
            {storeName}
            <span className="text-primary">.</span>
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">
            {settings.tagline || STORE_SETTINGS_DEFAULTS.tagline}
          </p>
          {settings.supportEmail || settings.supportPhone || settings.address ? (
            <div className="space-y-1 pt-1 text-sm text-muted-foreground">
              {settings.supportEmail ? (
                <p>
                  <a
                    href={`mailto:${settings.supportEmail}`}
                    className="hover:text-foreground"
                  >
                    {settings.supportEmail}
                  </a>
                </p>
              ) : null}
              {settings.supportPhone ? (
                <p>
                  <a
                    href={`tel:${settings.supportPhone.replace(/[^0-9+]/g, "")}`}
                    className="hover:text-foreground"
                  >
                    {settings.supportPhone}
                  </a>
                </p>
              ) : null}
              {settings.address ? (
                <p className="max-w-sm whitespace-pre-line">{settings.address}</p>
              ) : null}
            </div>
          ) : null}
          {socialLinks.length > 0 ? (
            <ul aria-label="Social media" className="flex flex-wrap gap-2 pt-2">
              {socialLinks.map((link) => (
                <li key={link.label}>
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex rounded-md border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link href="/products" className="text-muted-foreground hover:text-foreground">
            All products
          </Link>
          <Link href="/products?featured=true" className="text-muted-foreground hover:text-foreground">
            Featured
          </Link>
          <Link href="/login" className="text-muted-foreground hover:text-foreground">
            Sign in
          </Link>
          <Link href="/register" className="text-muted-foreground hover:text-foreground">
            Create account
          </Link>
        </nav>
      </div>

      <div className="border-t">
        <p className="mx-auto max-w-7xl px-4 py-4 text-xs text-muted-foreground">
          © {COPYRIGHT_YEAR} {storeName}. All rights reserved.
        </p>
      </div>
    </footer>
  );
}

/** Static fallback shown while the settings read streams in. */
export function SiteFooterFallback() {
  return <FooterContent settings={{ ...STORE_SETTINGS_DEFAULTS }} />;
}

/**
 * Storefront footer — the tagline, contact details, address and brand name
 * come from /dashboard/settings. Deferred with `connection()` so the
 * storefront shell still prerenders without a database; wrapped in
 * <Suspense> by the store layout.
 */
export async function SiteFooter() {
  await connection();

  let settings: StoreSettingsDTO = { ...STORE_SETTINGS_DEFAULTS };
  try {
    settings = await getStoreSettings();
  } catch {
    settings = { ...STORE_SETTINGS_DEFAULTS };
  }

  return <FooterContent settings={settings} />;
}
