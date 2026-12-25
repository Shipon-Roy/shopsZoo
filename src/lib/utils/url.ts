/**
 * Returns true only for absolute http(s) URLs.
 *
 * Store settings (social links) come from dashboard input and are rendered
 * as `href`s in the storefront footer — validating the protocol both on
 * write (Zod) and on read keeps `javascript:`/`data:` URLs out.
 */
export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
