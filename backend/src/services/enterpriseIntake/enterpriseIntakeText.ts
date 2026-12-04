/**
 * enterpriseIntakeText: dependency-free text helpers for everything the Enterprise Intake service writes to Basecamp
 * or hands to E-Intake. Kept apart so modules on both sides can share them without an import cycle (BT1.3).
 */

/** Basecamp rule for this repo: ASCII only. Accents are folded, anything else dropped. */
export function ascii(v: unknown): string {
  return String(v ?? '')
    .normalize('NFKD')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');
}

/** ASCII, then HTML-escaped, for Basecamp rich text. */
export function esc(v: unknown): string {
  return ascii(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Signed links never leave the server, even if one slipped into a field: any URL carrying a token, signature or
 * expiry parameter, including the read-only "View as" form (#t=...).
 */
export const stripSignedLinks = (s: string): string =>
  s.replace(/https?:\/\/\S*(?:token|sig|signature|expires|[#?&]t)=\S*/gi, '[link removed]');
