import { QueryTypes } from 'sequelize';
import { env } from '../../config/env';
import { isWatchUrl, type LandingPageContentShape } from '../../schemas/landingPageContentSchema';
import { isAllowedCtaHref } from '../marketing/landingPageCtaPolicy';
import { nextMondayBuild, type MondayBuild } from '../mondayBuild/nextMondayBuild';
import { BRAND_PAGE_FROM } from './contentAttribution';
import { ENGINE_BRAND } from './engineBrand';
import { LINK_CODE_PARAM, linkCodeIn } from './contentTouches';

/**
 * What the brand's landing page adds at the moment it is served (BE7.2). The copy itself is an ordinary landing page row,
 * edited in the builder; three things in it are live:
 *   {{monday_session}}   the next Monday session's name, date and time, or a plain line when none is known
 *   watch                the brand's latest published video
 *   the buttons          carry the visitor's tracked link on to the form, so the lead can name the post
 *
 * A live part that cannot be read is left out and logged. It never stops the page.
 */
export const BRAND_PAGE_PATH = `/${ENGINE_BRAND.slug}`;
export const BRAND_PAGE_SLUG = 'home';

export interface PageContext { monday: MondayBuild | null; watchUrl: string | null; query: Record<string, unknown> }

const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
/** The forms store 500 characters of the address. Ours are far shorter; a longer value is not ours and is dropped. */
const MAX_VALUE = 60;

/** A sign-up address with the visitor's tracked link added. Anything that is not a sign-up address is returned as it is. */
export function carryLink(href: string, query: Record<string, unknown>): string {
  if (!href.startsWith('/') || !isAllowedCtaHref(href)) return href;
  const [path, existing = ''] = href.split('?', 2);
  const q = new URLSearchParams(existing);
  q.set('from', BRAND_PAGE_FROM);
  const code = typeof query[LINK_CODE_PARAM] === 'string' ? linkCodeIn(`/?${LINK_CODE_PARAM}=${encodeURIComponent(query[LINK_CODE_PARAM] as string)}`) : null;
  if (code) q.set(LINK_CODE_PARAM, code);
  for (const k of UTM) {
    const v = query[k];
    if (typeof v === 'string' && v && encodeURIComponent(v).length <= MAX_VALUE) q.set(k, v);
  }
  return `${path}?${q.toString()}`;
}

export const mondayLine = (m: MondayBuild | null): string =>
  m ? `${m.title}, ${m.date_label} at ${m.time_label}` : 'the date is being confirmed';

function mapCtas(node: unknown, query: Record<string, unknown>): unknown {
  if (Array.isArray(node)) return node.map((n) => mapCtas(n, query));
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => {
    const href = k === 'cta' && v && typeof v === 'object' ? (v as { href?: unknown }).href : undefined;
    return [k, typeof href === 'string' ? { ...(v as object), href: carryLink(href, query) } : mapCtas(v, query)];
  }));
}

/** Pure: the content as this visitor sees it. */
export function resolveBrandPage(content: LandingPageContentShape, ctx: PageContext): LandingPageContentShape {
  const filled = JSON.parse(JSON.stringify(content), (_k, v) =>
    typeof v === 'string' ? v.replace(/\{\{\s*monday_session\s*\}\}/g, () => mondayLine(ctx.monday)) : v) as LandingPageContentShape;
  const sections = filled.sections.map((s) =>
    s.type === 'text' && s.watch && !s.watch.href && ctx.watchUrl ? { ...s, watch: { ...s.watch, href: ctx.watchUrl } } : s);
  const image = filled.socialImage;
  return {
    ...filled,
    // A link preview needs a full address.
    ...(image?.src.startsWith('/') ? { socialImage: { ...image, src: `${env.publicAppUrl.replace(/\/+$/, '')}${image.src}` } } : {}),
    sections: mapCtas(sections, ctx.query) as LandingPageContentShape['sections'],
  };
}

/** The newest video the brand has live on a network, as a link people can watch. */
export async function latestVideoUrl(brandId: string): Promise<string | null> {
  const { sequelize } = await import('../../config/database');
  const [row] = await sequelize.query<{ permalink: string }>(
    `SELECT p.permalink FROM external_publications p
      WHERE p.brand_id = :brandId AND p.current_status = 'live' AND p.removed_at IS NULL AND p.permalink IS NOT NULL
        AND EXISTS (SELECT 1 FROM content_item_media m JOIN media_assets a ON a.id = m.media_asset_id
                     WHERE m.content_item_id = p.content_item_id AND a.mime_type LIKE 'video/%')
      ORDER BY p.published_at DESC NULLS LAST, p.id
      LIMIT 1`,
    { replacements: { brandId }, type: QueryTypes.SELECT },
  );
  return row && isWatchUrl(row.permalink) ? row.permalink : null;
}

export interface LiveParts { monday(): Promise<MondayBuild | null>; watchUrl(brandId: string): Promise<string | null> }
export const liveParts: LiveParts = { monday: () => nextMondayBuild(), watchUrl: latestVideoUrl };

export async function brandPageContent(content: LandingPageContentShape, brandId: string, query: Record<string, unknown>, parts: LiveParts = liveParts): Promise<LandingPageContentShape> {
  const safe = async <T>(name: string, read: () => Promise<T | null>): Promise<T | null> => {
    try { return await read(); } catch (err) {
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'brand_content', event: 'landing_page_part_missing', outcome: 'partial',
        error_class: (err as Error)?.name ?? 'Error', context: { part: name, brand_id: brandId, message: String((err as Error)?.message ?? err).slice(0, 200) },
      }));
      return null;
    }
  };
  const [monday, watchUrl] = await Promise.all([safe('monday', () => parts.monday()), safe('watch', () => parts.watchUrl(brandId))]);
  return resolveBrandPage(content, { monday, watchUrl, query });
}
