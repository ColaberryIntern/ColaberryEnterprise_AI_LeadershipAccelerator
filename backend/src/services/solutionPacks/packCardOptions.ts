import { z } from 'zod';
import type { SolutionPackRow } from './packSchema';
import type { PackStore } from './packStore';

/**
 * SP2.1: the Solution Packs the public card (/ali) offers as gold-star options, ranked above the analyzed-projection
 * opportunities because they are working demos, not estimates.
 *
 * - Live packs only. A draft never shows on the card, not even to a signed-in admin (the admin previews a draft on
 *   /solutions/<slug> instead).
 * - Order: the pack order, which is creation order (insurance first, then the next pack each week), slug as the
 *   tie-break so the order is deterministic. At most MAX_CARD_PACKS.
 * - Only the four fields the card shows: slug, industry, headline (the flyer headline) and tagline (the promise).
 *   The full public view is read by the demo itself through GET /api/solutions/<slug>, on the card's own session.
 *
 * Failure modes: the pack read is bounded by CARD_PACKS_TIMEOUT_MS. A database error, a stored pack that no longer
 * parses (StoredPackInvalid) or a timeout returns no options plus the error class, so the card still loads exactly
 * as it did before packs existed; the route logs the class. No retry: the next card load reads again.
 */
export const CardPackOption = z.object({
  slug: z.string(), industry: z.string(), headline: z.string(), tagline: z.string(),
}).strict();
export type CardPackOption = z.infer<typeof CardPackOption>;

export const MAX_CARD_PACKS = 6;
export const CARD_PACKS_TIMEOUT_MS = 2000;

export type CardPackRead =
  | { ok: true; options: CardPackOption[] }
  | { ok: false; options: []; errorClass: string };

/** Live packs in pack order, as card options. Pure. */
export function cardPackOptionsFrom(rows: ReadonlyArray<SolutionPackRow>): CardPackOption[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => r.status === 'live')
    .slice()
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.slug.localeCompare(b.slug))
    .filter((r) => (seen.has(r.slug) ? false : (seen.add(r.slug), true)))
    .slice(0, MAX_CARD_PACKS)
    .map((r) => ({ slug: r.slug, industry: r.industry, headline: r.flyer.headline, tagline: r.names.promise }));
}

class CardPacksTimeout extends Error {
  readonly errorClass = 'TimeoutError';
  constructor(ms: number) { super(`solution pack list took longer than ${ms}ms`); this.name = 'TimeoutError'; }
}

const classOf = (err: unknown): string =>
  (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

/** The card's pack options, never throwing: a failure is { ok: false, options: [] } with its error class. */
export async function readCardPackOptions(store: Pick<PackStore, 'list'>, timeoutMs = CARD_PACKS_TIMEOUT_MS): Promise<CardPackRead> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new CardPacksTimeout(timeoutMs)), timeoutMs); });
  try {
    const rows = await Promise.race([store.list(), timeout]);
    return { ok: true, options: cardPackOptionsFrom(rows) };
  } catch (err) {
    return { ok: false, options: [], errorClass: classOf(err) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
