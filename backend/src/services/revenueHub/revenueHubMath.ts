/**
 * RV2.1: the pure arithmetic behind the summary. No I/O here, so every rule is tested directly.
 */
import { centralDayBounds } from '../maya/centralTime';
import type { RevenueTransaction } from '../revenuePaymentsService';
import { stageOf } from '../enterpriseIntake/enterpriseIntakeSync';
import type EnterpriseIntake from '../../models/EnterpriseIntake';
import type { BrandKey } from '../revenueFlow/revenueBrandVocabulary';
import { UNASSIGNED_BRAND_KEY } from '../revenueFlow/revenueBrandVocabulary';

export const WINDOW_DAYS = 30;
export const TIMEZONE = 'America/Chicago';

export interface Window { start: Date; end: Date }

/**
 * The last 30 Central calendar days, today included (assumption A10).
 *
 * Built from Central midnights rather than `now - 30 * 24h`, so the window is the same all day
 * (the same request twice gives the same body) and a DST change inside the window neither adds
 * nor drops an hour. Each step back lands at Central noon before taking that day's midnight, so
 * a 23- or 25-hour day can never push the step into the neighbouring day.
 */
export function centralWindow(now: Date, days = WINDOW_DAYS): Window {
  const today = centralDayBounds(now);
  let start = today.start;
  for (let i = 1; i < days; i += 1) {
    start = centralDayBounds(new Date(start.getTime() - 12 * 60 * 60 * 1000)).start;
  }
  return { start, end: today.end };
}

export const toCents = (dollars: number): number => Math.round(dollars * 100);

/**
 * Cash in a window, by the same rules as the all-time summary in revenuePaymentsService:
 * collected is every `counted` row; refunds are succeeded refund rows (stored negative); net is
 * collected minus refunds. A row without a date cannot be placed in a window and is left out.
 */
export function cashInWindow(rows: readonly RevenueTransaction[], w: Window): { collected: number; net: number } {
  let collected = 0;
  let refunds = 0;
  for (const r of rows) {
    if (!r.date) continue;
    const t = Date.parse(r.date);
    if (Number.isNaN(t) || t < w.start.getTime() || t >= w.end.getTime()) continue;
    if (r.type === 'refund') {
      // The transaction list shows refunds negative and the raw rows store them positive; the
      // magnitude is what comes off net either way.
      if (r.status === 'succeeded') refunds += toCents(Math.abs(r.amount));
    } else if (r.counted) {
      collected += toCents(r.amount);
    }
  }
  return { collected, net: collected - refunds };
}

export type IntakeStageFields = Pick<Partial<EnterpriseIntake>,
  'lost_at' | 'signed_at' | 'proposal_sent_at' | 'options_email_sent_at' | 'researched_at' | 'understanding_id'>;

/** Signed and in flight (A8: neither signed nor lost), by the stage rule the Enterprise screen uses. */
export function enterpriseCounts(rows: readonly IntakeStageFields[]): { inFlight: number; signed: number } {
  let inFlight = 0;
  let signed = 0;
  for (const r of rows) {
    const stage = stageOf(r);
    if (stage === 'Signed') signed += 1;
    else if (stage !== 'Lost') inFlight += 1;
  }
  return { inFlight, signed };
}

/**
 * Which brand a tracked site belongs to (A9). Only the two sites the stream map already ties to a
 * brand are mapped; every other site counts as unassigned, never guessed into a brand.
 */
export const SITE_BRAND: Readonly<Record<string, BrandKey>> = {
  colaberry: 'colaberry-training',
  enterprise: 'colaberry-enterprise',
};

export interface SiteVisitors { site_slug: string; unique_visitors: number }

/**
 * Visitors for one brand, or null when no tracked site can belong to that brand (then: not
 * measured). A brand that has a site, or 'unassigned', but no rows in the window is a real 0:
 * getSitesBreakdown omits sites with no sessions, so absence of rows is not absence of tracking.
 */
export function visitorsForBrand(sites: readonly SiteVisitors[], brand: BrandKey): number | null {
  const tracked = brand === UNASSIGNED_BRAND_KEY || Object.values(SITE_BRAND).includes(brand);
  if (!tracked) return null;
  return sites
    .filter((s) => (SITE_BRAND[s.site_slug] ?? UNASSIGNED_BRAND_KEY) === brand)
    .reduce((n, s) => n + Number(s.unique_visitors || 0), 0);
}
