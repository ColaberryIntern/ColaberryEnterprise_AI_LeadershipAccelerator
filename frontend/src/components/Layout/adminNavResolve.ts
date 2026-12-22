import type { NavLink } from './adminNav';

/**
 * RV1.4: one sidebar entry can stand for a workspace that several sections reach (the Revenue Command Center serves
 * revenue, leads and lead_queue holders). These pure helpers read a link's optional `fallbacks`, `keywords` and
 * `alsoActiveOn`; a link without them behaves exactly as before, so every other entry is untouched.
 */

/**
 * The link as this viewer should see it, or null when they may not reach it. A viewer holding the link's own section
 * gets it unchanged; otherwise the first fallback whose section they hold, with its path and section swapped in (so the
 * route gate admits where it points); otherwise null.
 */
export function resolveLink(link: NavLink, canSection: (section: string) => boolean): NavLink | null {
  if (link.section && canSection(link.section)) return link;
  const fb = (link.fallbacks ?? []).find((f) => canSection(f.section));
  return fb ? { ...link, path: fb.path, section: fb.section } : null;
}

/** Whether the Jump-to search query (already trimmed and lower-cased) matches the link's label or keywords. */
export function linkMatchesQuery(link: NavLink, q: string): boolean {
  return [link.label, ...(link.keywords ?? [])].some((w) => w.toLowerCase().includes(q));
}

const under = (pathname: string, p: string) => pathname === p || pathname.startsWith(p + '/');

/** Whether the link is the current page: its own path or one of the pages its workspace wraps (`/`-delimited). */
export function linkActiveOn(link: NavLink, pathname: string): boolean {
  return under(pathname, link.path) || (link.alsoActiveOn ?? []).some((p) => under(pathname, p));
}

/** Every in-app path a link can open: its own and its fallbacks' (for the bridge allowlist). */
export function linkPaths(link: NavLink): string[] {
  return [link.path, ...(link.fallbacks ?? []).map((f) => f.path)];
}
