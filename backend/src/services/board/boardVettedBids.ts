/**
 * Vetted bids on the Tab Board (CC-20261201-4x3a, Ali 2026-12-02): "only show gov contracts that have been actually
 * assigned to an intern and those that have been vetted from the report, so I can start things off by using Claude Code
 * to make sure this is a proposal we want to go through. From that tab I can then make the necessary steps to assign the
 * intern."
 *
 * "Vetted" is exactly the morning Gov pursuit email's "Vetted: read these first" list: buildDiscoveryBoard's rows with
 * stage 'vetted' (the AI read the ZIP and recommends pursuing; nobody has approved, assigned, flagged or hidden it). The
 * same function feeds the email and the Enterprise discovery page, so the three cannot disagree.
 *
 * A vetted bid has no delivery project yet (one is created on approval), so it is keyed by its discovery id, never by a
 * project id, and it gets no Basecamp list here: the list comes once it is a contract with an intern.
 *
 * Failure: every read (gov container, Opportunity Pulse feed, saved facts) fails on its own into [], logged with an
 * error class; the board then shows no vetted bids and everything else as normal. No retry here (the feed client already
 * retries once); the next queue read tries again.
 * Cost: the board reads the queue every minute per approver, so the result is kept for CACHE_MS (10 minutes). The email
 * goes once a day, and a bid's vetting changes on the scale of hours, so ten minutes stale is acceptable.
 */
import type { BoardRow } from '../factory/opportunities/govDiscoveryBoard';

export interface QueueVettedItem {
  /** The discovery id (Bonfire opportunity id). The qualification workspace key is `gws:<id>`. */
  id: string;
  title: string;
  agency: string | null;
  closeDate: string | null;
  daysLeft: number | null;
  /** 5 days or fewer to close: shown at the BOTTOM of Needs you, like a priority contract. */
  priority: boolean;
  fitScore: number | null;
  /** The feed's contract value in USD and how sure it is (published_ceiling | estimated | unverified), or null. */
  estimatedValue: number | null;
  valueBasis: string | null;
  category: string | null;
  /** The AI's capability match, 0-100, or null. */
  coveragePct: number | null;
  /** Why the AI recommends pursuing (plain text from the vetting). */
  reason: string | null;
  quote: string | null;
  /** The Enterprise qualification workspace for this bid ("Open and read" in the email). */
  openUrl: string;
  /** The bid on Bonfire, https only, or null. */
  sourceUrl: string | null;
}

export const CACHE_MS = 10 * 60_000;
let cache: { at: number; items: QueueVettedItem[] } | null = null;

const httpsOrNull = (u: unknown): string | null => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);
const text = (s: unknown, max: number): string | null => (typeof s === 'string' && s.trim() ? s.trim().slice(0, max) : null);

/** PURE. The board's vetted rows as queue cards, soonest close first (an unknown date last). */
export function toVettedItems(rows: readonly BoardRow[], today: string, qualifyUrl: (uuid: string, title?: string | null, agency?: string | null) => string,
  daysUntil: (d: string | null | undefined, today: string) => number | null, isPriority: (d: number | null) => boolean): QueueVettedItem[] {
  return rows.filter((r) => r.stage === 'vetted').map((r) => {
    const o = r.opportunity, daysLeft = daysUntil(o.closeDate, today);
    return {
      id: String(o.uuid), title: String(o.title), agency: o.agency || null, closeDate: o.closeDate ?? null, daysLeft,
      priority: isPriority(daysLeft), fitScore: typeof o.fitScore === 'number' ? o.fitScore : null,
      estimatedValue: typeof o.estimatedValue === 'number' ? o.estimatedValue : null, valueBasis: o.valueBasis ?? null,
      category: text(o.category, 120),
      coveragePct: typeof r.vetting?.coveragePct === 'number' ? r.vetting.coveragePct : null,
      reason: text(r.vetting?.reason, 1200), quote: text(r.vetting?.quote, 600),
      openUrl: qualifyUrl(o.uuid, o.title, o.agency), sourceUrl: httpsOrNull(o.sourceUrl),
    };
  }).sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.title.localeCompare(b.title));
}

/** The vetted bids, cached CACHE_MS. Never throws: a failed read is logged and gives []. */
export async function vettedBids(now = Date.now()): Promise<QueueVettedItem[]> {
  if (cache && now - cache.at < CACHE_MS) return cache.items;
  let items: QueueVettedItem[] = [];
  try {
    const { lookupGovContractsContainer } = await import('../../scripts/lib/factoryDemoContainer');
    const container = await lookupGovContractsContainer();
    if (container) {
      const { fetchBestFitOpportunities } = await import('../factory/opportunities/oppPulseClient');
      const { loadBoardFacts } = await import('../factory/opportunities/govDiscoveryBoardFacts');
      const { buildDiscoveryBoard } = await import('../factory/opportunities/govDiscoveryBoard');
      const { centralToday } = await import('../factory/opportunities/govOpportunitySweep');
      const { qualifyUrl, daysUntil } = await import('../factory/opportunities/govPursuitEmail');
      const { isPriority } = await import('./boardGovBrief');
      const [feed, facts] = await Promise.all([fetchBestFitOpportunities(), loadBoardFacts(container.tenant.id)]);
      const today = centralToday();
      const board = buildDiscoveryBoard(feed.opportunities, { ...facts, sweepActs: facts.sweepActs !== false && feed.source === 'live' }, today);
      items = toVettedItems(board.rows, today, qualifyUrl, daysUntil, isPriority);
    }
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_queue_vetted_failed', error_class: (err as Error)?.name ?? 'UnknownError' }));
    return cache ? cache.items : []; // keep showing the last good list rather than blanking it
  }
  cache = { at: now, items };
  return items;
}

/** A bid someone just passed on leaves the cached list at once (it is gone for everyone after the next read anyway). */
export function forgetVetted(id: string): void {
  if (cache) cache = { at: cache.at, items: cache.items.filter((b) => b.id !== id) };
}

/** Tests only. */
export function resetVettedCache(): void { cache = null; }
