import { env } from '../../config/env';
import { connectUrl, resolveCode, type Deps as SourceDeps } from '../synapseConnect/leadSourceService';
import type { FieldSourceRow } from '../synapseConnect/leadSourceStore';
import type { PackStore } from './packStore';

/**
 * Where a code lands (SP1.3). A code with a Solution Pack opens that pack's try-it page, /solutions/<slug>?s=<code>;
 * any other code opens the card, /ali?s=<code>. The printed QR encodes this URL directly, and the card page also
 * forwards to it (GET /api/ali/card answers redirect_to), so an old /ali?s=<code> link still lands on the pack.
 */
export const SOLUTIONS_PATH = '/solutions';

export function packPath(slug: string, code?: string | null): string {
  const base = `${SOLUTIONS_PATH}/${encodeURIComponent(slug)}`;
  return code ? `${base}?s=${encodeURIComponent(code)}` : base;
}

export function packUrl(slug: string, code?: string | null, base: string = env.publicAppUrl): string {
  return `${base.replace(/\/+$/, '')}${packPath(slug, code)}`;
}

/** The pack slug a source lands on, or null (no pack, or the pack is gone). */
export async function packSlugOf(source: Pick<FieldSourceRow, 'solution_pack_id'>, packs: Pick<PackStore, 'findById'>): Promise<string | null> {
  if (!source.solution_pack_id) return null;
  return (await packs.findById(source.solution_pack_id))?.slug ?? null;
}

/**
 * Where /ali?s=<code> should forward, or null to serve the card: the code's own source (matched, live) has a pack
 * that this visitor may see (live, or any status for an admin preview). Never forwards an unknown or ended code.
 */
export async function packRedirectFor(
  code: string | null | undefined, sources: SourceDeps, packs: Pick<PackStore, 'findById'>, adminPreview: boolean,
): Promise<string | null> {
  if (!code) return null;
  const { source, matched } = await resolveCode(code, sources);
  if (!matched || !source.solution_pack_id) return null;
  const pack = await packs.findById(source.solution_pack_id);
  if (!pack || (pack.status !== 'live' && !adminPreview)) return null;
  return packPath(pack.slug, source.code);
}

/** The public URL a source's QR encodes. */
export async function landingUrlOf(source: Pick<FieldSourceRow, 'code' | 'solution_pack_id'>, packs: Pick<PackStore, 'findById'>, base: string = env.publicAppUrl): Promise<string> {
  const slug = await packSlugOf(source, packs);
  return slug ? packUrl(slug, source.code, base) : connectUrl(source.code, base);
}
