/**
 * Where a link may sit in a brand post (BE7.1, BCE-25; 06_TRACKING_AND_LANDING_PAGE.md "Where the link goes").
 *
 *   - Only an offer post carries a link. Every other post points at the profile, whose featured link is tracked.
 *   - An offer post carries ONE link, its own tracked link, at the end. Only hashtags may follow it.
 *   - Ali can override any of this for a post. The override names the exact links he allowed, so a later edit that adds
 *     a different link is refused again.
 *
 * Pure: no I/O, no imports. A leaf on purpose, like crossPostRule.ts: services/content calls it at validation and at
 * approval, and services/brandContent already imports services/content.
 *
 * WHAT COUNTS AS A LINK: anything with http(s)://, www., a domain followed by a path, a query or an anchor (colaberry.ai/x, colaberry.ai?x=1), or a bare domain
 * of three or more parts (enterprise.colaberry.ai). LinkedIn makes all of these clickable. NOT HANDLED: a bare two-part
 * domain with no path ("colaberry.ai", "monday.com"), which is as often a product name as a link.
 * NOT A LINK: a technology name with a slash after it ("Node.js/Express", "ASP.NET/C#"), or a file name ("config.prod.json").
 *
 * WHICH POSTS: engine drafts (metadata.draft, set by the drafter). Posts written by hand in the composer keep the
 * brand's own link policy (brandGovernance linkPolicy 'offer_only'), which the same override also satisfies.
 */

const LINK = /https?:\/\/[^\s<>"']+|(?<![@\w.-])(?:www\.[^\s<>"']+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/|[?#](?=\w))[^\s<>"']+|(?:[a-z0-9-]{2,}\.){2,}[a-z]{2,}(?![\w@]))/gi;
/** No .js or .ts domain exists, so "Vue.js/Nuxt" is a pair of names. .net does exist, so only the known pairs are named. */
const TECH_NAME = /^(?:[a-z0-9-]+\.(?:js|ts)\/|asp\.net\/(?:c#|core|mvc|blazor)(?![\w/-]))/i;
const TRAILING = /[.,;:!?)\]}'"]+$/;
/** Whole match only: "site.example.com/report.pdf" is still a link. */
const FILE_NAME = /^[\w.-]+\.(?:json|pdf|csv|xlsx|docx|pptx|png|jpg|html|txt|ya?ml)$/i;

/** Every link in the text, in order, without the punctuation that follows it. */
export function findLinks(text: string | null | undefined): string[] {
  return [...(text ?? '').matchAll(LINK)].map((m) => m[0].replace(TRAILING, '')).filter((l) => l && !TECH_NAME.test(l) && !FILE_NAME.test(l));
}

export interface LinkOverride { links: string[]; by: string | null; email: string | null; at: string; revision: number }

interface PlacementMeta {
  hasOffer?: unknown;
  link_override?: { links?: unknown } | null;
  draft?: { link?: { url?: unknown } | null } | null;
}

/** True when Ali allowed every link now in the body. A body with no link has nothing to override. */
export function linkOverrideCovers(body: string | null | undefined, metadata: unknown): boolean {
  const allowed = (metadata as PlacementMeta | null)?.link_override?.links;
  if (!Array.isArray(allowed)) return false;
  const links = findLinks(body);
  return links.length > 0 && links.every((l) => allowed.includes(l));
}

/** Only whitespace, closing punctuation and hashtags may follow the link. */
function atEnd(body: string, link: string): boolean {
  const after = body.slice(body.lastIndexOf(link) + link.length);
  return after.replace(/#[\p{L}\p{N}_-]+/gu, '').replace(/[\s.,;:!?)\]}'"]+/g, '') === '';
}

/** Why an engine draft's links cannot be approved, or null when they can. */
export function linkPlacementRefusal(body: string | null | undefined, metadata: unknown): string | null {
  const meta = metadata as PlacementMeta | null;
  if (!meta?.draft || typeof meta.draft !== 'object') return null;
  const text = body ?? '';
  const links = findLinks(text);
  if (links.length === 0 || linkOverrideCovers(text, meta)) return null;
  if (meta.hasOffer !== true) {
    return `Only offer posts carry a link. Remove ${links.join(' and ')}, or approve the post with the link.`;
  }
  if (links.length > 1) return `An offer post carries one link, at the end. This one has ${links.length}: ${links.join(' and ')}.`;
  const own = meta.draft.link?.url;
  if (typeof own === 'string' && own && links[0] !== own) {
    return `An offer post carries its own tracked link, ${own}, so its clicks are counted. This one links to ${links[0]}.`;
  }
  if (!atEnd(text, links[0])) return `The link goes at the end of an offer post. Move ${links[0]} to the last line.`;
  return null;
}
