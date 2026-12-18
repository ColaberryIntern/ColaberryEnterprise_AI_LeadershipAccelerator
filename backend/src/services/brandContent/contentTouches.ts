import { firstAndLastContent, type Touchpoint } from '../marketing/attributionModels';
import type { BrandLinkKind } from './brandUtm';

/**
 * Which of the brand's posts and videos brought a person here (BE7.2, BCE-28). Pure: no database.
 *
 * HOW A VISIT IS TIED TO A LINK. The /r/ redirect adds the link's own code to the address (`tl=<code>`) for the brand's
 * links only, and the landing page's two doors pass it on. Every page view keeps its full address, so the code survives
 * even when a second link is opened in the same session, where the session's UTM values do not.
 *
 * NEVER GUESSED. Only a code that belongs to a real brand link is a touch. No code means "direct or unknown", whatever
 * the UTM values, the referrer or the person's own answer say.
 */

/** The query parameter that carries a tracked link's short code. */
export const LINK_CODE_PARAM = 'tl';
/** The generated short code alphabet (trackedLinkRedirectSchema.ts). */
const CODE = /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4,32}$/;

/** The brand link code in an address, or null. Takes a full URL or a path. */
export function linkCodeIn(pageUrl: string | null | undefined): string | null {
  if (!pageUrl) return null;
  let code: string | null;
  try { code = new URL(pageUrl, 'https://x.invalid').searchParams.get(LINK_CODE_PARAM); } catch { return null; }
  return code && CODE.test(code) ? code : null;
}

export interface BrandLink { id: string; code: string; brandId: string; tenantId: string; kind: BrandLinkKind; ref: string; contentItemId: string | null }

/** One visit that came through one of the brand's links. */
export interface ContentTouch { at: string; link_id: string; kind: BrandLinkKind; ref: string; content_item_id: string | null }

export interface ContentAttribution { first: ContentTouch | null; last: ContentTouch | null; via_profile: boolean }

const asTouchpoint = (t: ContentTouch): Touchpoint & { touch: ContentTouch } => ({
  occurredAt: t.at,
  source: t.kind.startsWith('youtube') ? 'youtube' : 'linkedin',
  isDirect: false,
  // A video has its own identity even before its post exists, so it is credited by its brief; the profile link is no post.
  contentItemId: t.kind === 'profile' ? null : t.content_item_id ?? t.ref,
  touch: t,
});

/**
 * The first and last content item, from what was already stored plus what was just seen. Running it again with the same
 * touches gives the same answer, and an earlier touch found later (the page views arrive after the form) moves "first"
 * back, never forward.
 */
export function mergeTouches(stored: ContentAttribution | null | undefined, seen: readonly ContentTouch[]): ContentAttribution {
  const all = [stored?.first, stored?.last, ...seen].filter((t): t is ContentTouch => !!t && !Number.isNaN(Date.parse(t.at)));
  const { first, last } = firstAndLastContent(all.map(asTouchpoint));
  return {
    first: first?.touch ?? null,
    last: last?.touch ?? null,
    via_profile: !!stored?.via_profile || seen.some((t) => t.kind === 'profile'),
  };
}

export type TrackedSource = 'content' | 'profile' | 'direct_or_unknown';
export const SOURCE_LABEL: Record<TrackedSource, string> = { content: 'A post or video', profile: 'Your LinkedIn profile link', direct_or_unknown: 'direct or unknown' };
export function trackedSource(a: ContentAttribution | null | undefined): TrackedSource {
  if (a?.first) return 'content';
  return a?.via_profile ? 'profile' : 'direct_or_unknown';
}

/** "What brought you here?" The person's own answer: kept beside the tracked source, never in place of it. */
export const HEARD_FROM = ['linkedin', 'youtube', 'event', 'referral', 'other'] as const;
export type HeardFrom = (typeof HEARD_FROM)[number];
/** An unknown or blank answer is no answer. It must never cost anyone their form. */
export const heardFrom = (v: unknown): HeardFrom | null => (HEARD_FROM as readonly unknown[]).includes(v) ? (v as HeardFrom) : null;
