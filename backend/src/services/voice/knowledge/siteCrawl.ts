/**
 * Voice Studio website import, step 1: read a business's own website (one site, at most MAX_PAGES pages).
 *
 * The address is typed by a full admin, but the pages are someone else's. Every page is read through
 * fetchCompanyDocument (enterpriseIntake/companySiteFetch.ts): public host names only, every redirect hop
 * re-checked, a timeout and a size cap per page. This module adds the crawl rules:
 *   - same site only: the start host, with or without "www." (a redirect to another site is dropped);
 *   - pages a caller would ask about first (prices, specials, services, hours, locations, FAQ), scored by
 *     the words in the address, shallow paths before deep ones, then alphabetical, so a re-run picks the
 *     same pages from the same site;
 *   - never /api/, never files (images, PDFs, scripts, feeds), no query strings or #fragments;
 *   - at most MAX_PAGES pages, CONCURRENCY at a time, and one overall deadline. A page that fails is skipped.
 *
 * Failure modes handled: unreadable start page (returns no pages; the caller reports it), slow or failing
 * pages (skipped), a site with thousands of pages (capped). Not handled: pages that only render in a browser
 * (their text comes back nearly empty, so they yield few or no answers; the review screen shows that).
 */
import * as cheerio from 'cheerio';
import { fetchCompanyDocument, isHtmlDocument, pageText } from '../../enterpriseIntake/companySiteFetch';

export const MAX_PAGES = 25;
export const CONCURRENCY = 4;
export const CRAWL_DEADLINE_MS = 90_000;

export interface CrawledPage { url: string; title: string; text: string }
export interface CrawlResult { pages: CrawledPage[]; failed: number }
export interface CrawlDeps {
  fetchDocument: (url: string) => Promise<{ url: string; type: string; body: string } | null>;
  now: () => number;
}

const FILE_EXT = /\.(?:jpe?g|png|gif|webp|svg|ico|pdf|zip|css|js|json|xml|rss|txt|mp4|mp3|woff2?|ttf|docx?|xlsx?)$/i;
const WEIGHTS: Array<[RegExp, number]> = [
  [/price|pricing|cost|coupon|special|offer|deal|promo/i, 10],
  [/service|oil|brake|tire|battery|alignment|repair|maintenance|inspection|diagnos|menu/i, 6],
  [/hour|location|contact|about|faq|warrant|appointment|schedule|financ|payment|polic/i, 5],
];

const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, '');

/** The page's address without its fragment and query, or null when it is not a page of this site. Pure. */
export function sitePageUrl(href: string, base: URL, siteHost: string): string | null {
  let u: URL;
  try { u = new URL(href, base); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (bareHost(u.hostname) !== bareHost(siteHost)) return null;
  if (/^\/api(\/|$)/i.test(u.pathname) || FILE_EXT.test(u.pathname)) return null;
  u.hash = ''; u.search = '';
  return u.toString();
}

/**
 * A space before every block-level tag, so the page's text keeps block boundaries ("SAVE $80 BRAKE SERVICE $40 PER
 * AXLE", not "SAVE $80BRAKE SERVICE$40 PER AXLE"). Inline tags (span, a, b) are left alone so words stay whole. Pure.
 */
export function spaceBlocks(html: string): string {
  return html.replace(/<\/?(?:p|div|li|ul|ol|h[1-6]|br|td|th|tr|section|article|header|button|dt|dd|label)\b/gi, ' $&');
}

/** The site's own page links in an HTML page, de-duplicated. Pure. */
export function siteLinks(html: string, base: URL, siteHost: string): string[] {
  const $ = cheerio.load(html);
  const out = new Set<string>();
  $('a[href]').each((_i, el) => { const u = sitePageUrl(String($(el).attr('href') ?? ''), base, siteHost); if (u) out.add(u); });
  return [...out];
}

/** How much a caller is likely to ask about this page, from its address alone. Higher first. Pure. */
export function pageScore(url: string): number {
  const path = new URL(url).pathname;
  const depth = path.split('/').filter(Boolean).length;
  const words = WEIGHTS.reduce((n, [re, w]) => n + (re.test(path) ? w : 0), 0);
  return words - Math.max(0, depth - 2) * 3;
}

/** Best pages first: score, then shallower, then alphabetical (stable across runs). Pure. */
export function rankPages(urls: readonly string[]): string[] {
  const depth = (u: string) => new URL(u).pathname.split('/').filter(Boolean).length;
  return [...urls].sort((a, b) => pageScore(b) - pageScore(a) || depth(a) - depth(b) || a.localeCompare(b));
}

/**
 * Read the start page, then the best-ranked pages it and later pages link to, up to MAX_PAGES. The start page
 * is always first. Never throws.
 */
export async function crawlSite(start: string, d: CrawlDeps): Promise<CrawlResult> {
  const deadline = d.now() + CRAWL_DEADLINE_MS;
  const first = await d.fetchDocument(start);
  if (!first) return { pages: [], failed: 1 };
  const siteHost = new URL(first.url).hostname;
  const seen = new Set<string>([sitePageUrl(first.url, new URL(first.url), siteHost) ?? first.url]);
  const pages: CrawledPage[] = [];
  let failed = 0;
  let frontier: string[] = [];

  const take = (doc: { url: string; type: string; body: string }) => {
    if (!isHtmlDocument(doc)) { pages.push({ url: doc.url, title: '', text: doc.body.replace(/\s+/g, ' ').slice(0, 6000) }); return; }
    const t = pageText(spaceBlocks(doc.body));
    pages.push({ url: doc.url, title: t.title, text: [t.description, t.text].filter(Boolean).join(' ').slice(0, 6000) });
    for (const link of siteLinks(doc.body, new URL(doc.url), siteHost)) if (!seen.has(link)) { seen.add(link); frontier.push(link); }
  };
  take(first);

  while (pages.length < MAX_PAGES && frontier.length > 0 && d.now() < deadline) {
    const ranked = rankPages(frontier);
    const batch = ranked.slice(0, Math.min(CONCURRENCY, MAX_PAGES - pages.length));
    frontier = ranked.slice(batch.length);
    const docs = await Promise.all(batch.map((u) => d.fetchDocument(u).catch(() => null)));
    for (const doc of docs) {
      if (!doc || bareHost(new URL(doc.url).hostname) !== bareHost(siteHost)) { failed += 1; continue; }
      // A link that redirected to a page already read (e.g. "/coupons" -> "/coupons/") is not read twice.
      if (pages.some((p) => p.url === doc.url)) continue;
      if (pages.length < MAX_PAGES) take(doc);
    }
  }
  return { pages, failed };
}

export const productionCrawlDeps = (): CrawlDeps => ({ fetchDocument: fetchCompanyDocument, now: () => Date.now() });
