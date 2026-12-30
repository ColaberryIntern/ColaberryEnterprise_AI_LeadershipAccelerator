import { fetchCompanyPage, normalizeSiteUrl, type SitePage } from '../enterpriseIntake/companySiteFetch';

/**
 * The visitor's own website as the demo's knowledge (SP1.2, Ali 2026-12-30: "the visitor's own website becomes the
 * agent's knowledge base"). Built on the guarded fetcher already on main, never a new one:
 * enterpriseIntake/companySiteFetch.fetchCompanyPage enforces http/https and standard ports, refuses IP literals and
 * local names, checks every resolved address is public inside the socket's own DNS lookup (no rebinding gap),
 * follows at most 3 redirects re-checking each hop, has an 8 s idle and 15 s hard deadline and a 600 KB cap, and
 * strips scripts and styles to text (6,000 characters a page). It never throws: a page it cannot read is null.
 *
 * What this module adds:
 *  - at most MAX_PAGES pages: the homepage plus EXTRA_PATHS on the same origin. fetchCompanyPage returns text, not
 *    links, so the extra pages are the common about/contact/services paths rather than links read from the HTML;
 *  - same site only: a page whose final URL (after redirects) is not on the visitor's site is dropped;
 *  - MAX_KNOWLEDGE_CHARS in total, identical pages counted once;
 *  - extractHours: office hours found in the text, to prefill the form's optional field.
 * Caching (24 h by site), the per-day read cap and the per-IP limit live with the caller (packDemo.ts, the route).
 * The text is UNTRUSTED: the prompt fences it with untrustedBlock and the hard rules override it (packDemoPrompt.ts).
 */
export const EXTRA_PATHS = ['/about', '/contact', '/services'] as const;
export const MAX_PAGES = 1 + EXTRA_PATHS.length;
export const MAX_KNOWLEDGE_CHARS = 12_000;

export type FetchPage = (url: string) => Promise<SitePage | null>;

/** The site's identity for caching and same-site checks: its hostname, lowercased, without a leading www. */
export function siteKeyOf(raw: string | null | undefined): string | null {
  const u = raw ? normalizeSiteUrl(raw) : null;
  return u ? u.hostname.toLowerCase().replace(/^www\./, '') : null;
}

/** True when `url` is on the site `key` (the same host, or a subdomain of it). */
export function sameSite(url: string, key: string): boolean {
  const host = siteKeyOf(url);
  return host !== null && (host === key || host.endsWith(`.${key}`));
}

export interface SiteRead { key: string; text: string; pages: string[] }

/** Read the homepage and up to EXTRA_PATHS.length more same-site pages, sequentially (polite to a small site). */
export async function readSite(raw: string, fetchPage: FetchPage = fetchCompanyPage): Promise<SiteRead | null> {
  const first = normalizeSiteUrl(raw);
  const key = siteKeyOf(raw);
  if (!first || !key) return null;
  const urls = [first.toString(), ...EXTRA_PATHS.map((p) => new URL(p, first.origin).toString())].slice(0, MAX_PAGES);
  const parts: string[] = [];
  const pages: string[] = [];
  const seen = new Set<string>();
  let used = 0;
  for (const url of urls) {
    if (used >= MAX_KNOWLEDGE_CHARS) break;
    const page = await fetchPage(url);
    if (!page || !sameSite(page.url, key)) continue;
    const body = [page.title, page.description, page.text].filter(Boolean).join('\n').trim();
    if (!body || seen.has(body)) continue;
    seen.add(body);
    const part = `Page: ${page.url}\n${body}`.slice(0, MAX_KNOWLEDGE_CHARS - used);
    parts.push(part);
    pages.push(page.url);
    used += part.length + 2;
  }
  return pages.length ? { key, text: parts.join('\n\n').slice(0, MAX_KNOWLEDGE_CHARS), pages } : null;
}

const DAY = '(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\\.?';
const TIME = '\\d{1,2}(?::\\d{2})?\\s?(?:a\\.?m\\.?|p\\.?m\\.?)';
const HOURS = new RegExp(`${DAY}(?:\\s?(?:-|to|through|thru|\\u2013)\\s?${DAY})?[,:]?\\s{0,3}${TIME}\\s?(?:-|to|\\u2013)\\s?${TIME}`, 'gi');

/** Office hours stated in the site text ("Mon-Fri 9am-5pm; Sat 10am-2pm"), or null. Pure. */
export function extractHours(text: string): string | null {
  const found = [...new Set((text.match(HOURS) ?? []).map((s) => s.replace(/\s+/g, ' ').replace(/\u2013/g, '-').trim().replace(/([ap]m)\.$/i, '$1')))].slice(0, 3);
  return found.length ? found.join('; ').slice(0, 160) : null;
}
