import { CARD_CONTENT } from '../synapseConnect/cardContent';
import { qrSvgForUrl } from '../synapseConnect/leadSourceService';
import type { FieldSourceRow } from '../synapseConnect/leadSourceStore';
import type { PackFlyer, SolutionPackRow } from './packSchema';
import { packUrl } from './packUrls';

/**
 * The half-page flyer data (SP1.4): one flyer per code, every one generated from the pack's flyer copy, each with its
 * own QR for /solutions/<slug>?s=<code>. The page (frontend AdminSolutionPackFlyerPage) lays them out 2-up on letter.
 *
 * The QR travels as an SVG data URI, so the page shows it with a plain <img> (no injected markup) and the browser
 * prints it crisp. The portrait and name are the card's own identity (cardContent.ts); with no portrait the page
 * shows the initials.
 */
export const MAX_FLYERS = 60;

export interface FlyerItem { code: string; label: string; area: string | null; url: string; qr_data_uri: string }
export interface FlyerSheet {
  pack: { slug: string; status: string; flyer: PackFlyer };
  identity: { name: string; initials: string; portrait_url: string | null };
  flyers: FlyerItem[];
  unknown_codes: string[];
}

export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

/** Flyers for the pack's own sources: the codes asked for (in that order), or every one of them. */
export async function flyerSheet(pack: SolutionPackRow, sources: readonly FieldSourceRow[], codes: readonly string[] | null, base?: string): Promise<FlyerSheet> {
  const own = sources.filter((s) => s.solution_pack_id === pack.id);
  const byCode = new Map(own.map((s) => [s.code, s]));
  const wanted = codes && codes.length ? [...new Set(codes.map((c) => c.toLowerCase()))] : own.map((s) => s.code);
  const picked = wanted.map((c) => byCode.get(c)).filter((s): s is FieldSourceRow => Boolean(s)).slice(0, MAX_FLYERS);
  const flyers: FlyerItem[] = [];
  for (const s of picked) {
    const url = packUrl(pack.slug, s.code, base);
    flyers.push({ code: s.code, label: s.name, area: s.area, url, qr_data_uri: svgDataUri(await qrSvgForUrl(url)) });
  }
  const { name, initials, portrait_url } = CARD_CONTENT.identity;
  return {
    pack: { slug: pack.slug, status: pack.status, flyer: pack.flyer },
    identity: { name, initials, portrait_url },
    flyers,
    unknown_codes: wanted.filter((c) => !byCode.has(c)),
  };
}
