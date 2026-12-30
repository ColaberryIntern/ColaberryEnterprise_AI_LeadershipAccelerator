import { sequelizeCardPerformanceStore, type CardPerformanceStore, type CardScope } from './cardPerformanceStore';
import { shapeCardPerformance } from './cardPerformanceReport';
import { CARD_PERFORMANCE_DAYS, type CardPerformance, type CardPerformanceDays } from './cardPerformanceTypes';

/**
 * How Ali's public card (/ali) performs: who opened it, what they did, the path from scan to lead and customer, by
 * source and by event or run, for the last 7, 30 or 90 Central days, with change against the previous window.
 * Read-only: cardPerformanceStore reads (one read-only transaction, statement timeout), cardPerformanceReport shapes.
 *
 * This is the report's ONE entry point: the admin route calls it, and a later emailed report should call it too
 * rather than re-querying. Scope (today: an optional source slug) is resolved here into a CardScope, the single place
 * a later card-owner scope for a sales team would be added.
 *
 * Live numbers EXCLUDE our own traffic: sessions marked is_internal (an admin was signed in on that browser) and
 * contacts with a colaberry.com / colaberry.ai email. Email link scanners and bots (is_scanner, connectScanner.ts) are
 * excluded the same way. All three are counted in `excluded` so the page can say so.
 *
 * Failure modes: an unknown source slug throws UnknownSourceError (the route answers 400); a database error or a
 * statement timeout propagates (the route logs its class and answers 500). Nothing is cached or written.
 */
export interface CardPerformanceDeps { store: CardPerformanceStore; now: () => Date }

const defaults: CardPerformanceDeps = { store: sequelizeCardPerformanceStore, now: () => new Date() };

export class UnknownSourceError extends Error {
  readonly errorClass = 'UnknownSource';
  constructor(slug: string) { super(`No source has the slug ${slug.slice(0, 40)}`); this.name = 'UnknownSourceError'; }
}

export function isCardPerformanceDays(n: number): n is CardPerformanceDays {
  return (CARD_PERFORMANCE_DAYS as readonly number[]).includes(n);
}

export interface CardPerformanceInput { days: CardPerformanceDays; source?: string | null }

export async function cardPerformance(input: CardPerformanceInput, deps: CardPerformanceDeps = defaults): Promise<CardPerformance> {
  const slug = input.source ?? null;
  const scope: CardScope = { sourceId: null };
  if (slug) {
    scope.sourceId = await deps.store.sourceIdForSlug(slug);
    if (!scope.sourceId) throw new UnknownSourceError(slug);
  }
  const raw = await deps.store.load(input.days, scope);
  return shapeCardPerformance(raw, input.days, deps.now(), slug);
}

/** Set what a source cost, in whole cents (0 allowed: "this source cost nothing"). false = no such source. */
export async function setSourceCost(sourceId: string, costCents: number, deps: CardPerformanceDeps = defaults): Promise<boolean> {
  return deps.store.setSourceCost(sourceId, costCents);
}
