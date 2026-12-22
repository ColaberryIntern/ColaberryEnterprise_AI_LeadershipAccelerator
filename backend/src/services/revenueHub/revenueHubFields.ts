/**
 * RV2.1: the numbers behind the Revenue flow strip and Today, as one table.
 *
 * Each field says which source fills it, which sections may see it, what unit it is in, and how a
 * brand filter applies to it. The composer (revenueHubSummary.ts) reads only this table, so the
 * question "who sees which number" has exactly one answer, and the tests read the same table.
 *
 * Sections (assumption A7, logged in the run's execution contract):
 *  - lead and pipeline numbers: `revenue` or `leads`, the two sections that open the Leads and
 *    Pipeline screens (frontend UNLISTED_PATH_SECTIONS after RV1.4);
 *  - the review queue's pending count: `lead_queue`, the section its own route requires;
 *  - everything else (traffic, enterprise, cash, subscriptions, booked): `revenue`.
 *
 * Brand (A9): no revenue table carries a brand (BRAND_BASIS in revenueBrandVocabulary.ts). A field
 * is either
 *  - `owner`: the whole source belongs to one brand by the repo's own stream map (BRAND_BY_STREAM),
 *    so it is that brand's number and no other brand's;
 *  - `site`: split by the visitor's site, which does map to a brand for two of the sites;
 *  - `none`: no brand basis at all; the field is returned unscoped and listed as such.
 */
import type { SectionKey } from '../access/mgmtRoles';
import type { BrandKey } from '../revenueFlow/revenueBrandVocabulary';
import { BRAND_BY_STREAM } from '../revenueFlow/streamBrands';

export const FIELD_KEYS = [
  'visitors30d',
  'leadsTotal',
  'queuePending',
  'pipelineOpen',
  'pipelineWeighted',
  'enterpriseInFlight',
  'enterpriseSigned',
  'cashCollected30d',
  'cashNet30d',
  'mrr',
  'activeSubscribers',
  'bookedAnnualized',
] as const;
export type FieldKey = typeof FIELD_KEYS[number];

export const SOURCE_KEYS = ['visitors', 'leads', 'queue', 'pipeline', 'enterprise', 'payments', 'subscriptions', 'booked'] as const;
export type SourceKey = typeof SOURCE_KEYS[number];

export type Unit = 'count' | 'usd_cents';
export type BrandRule = { kind: 'owner'; brand: BrandKey } | { kind: 'site' } | { kind: 'none' };

export interface FieldSpec {
  source: SourceKey;
  sections: readonly SectionKey[];
  unit: Unit;
  brand: BrandRule;
  /** Where the number comes from, in words a reader of the page can check. */
  from: string;
}

const LEADS_SIDE: readonly SectionKey[] = ['revenue', 'leads'];
const REVENUE: readonly SectionKey[] = ['revenue'];

function owner(brand: BrandKey | null): BrandRule {
  // A null owner would mean the stream belongs to no brand, which would make "owner" a lie.
  if (!brand) throw new Error('revenueHubFields: a stream owner must be a brand');
  return { kind: 'owner', brand };
}
const TRAINING = owner(BRAND_BY_STREAM.membership);
const ENTERPRISE = owner(BRAND_BY_STREAM.enterprise_site);
const NONE: BrandRule = { kind: 'none' };

export const FIELDS: Record<FieldKey, FieldSpec> = {
  visitors30d: { source: 'visitors', sections: REVENUE, unit: 'count', brand: { kind: 'site' },
    from: 'Unique visitors, last 30 days rolling, crawlers excluded (visitor_sessions)' },
  leadsTotal: { source: 'leads', sections: LEADS_SIDE, unit: 'count', brand: NONE,
    from: 'All leads on record (leads)' },
  queuePending: { source: 'queue', sections: ['lead_queue'], unit: 'count', brand: NONE,
    from: 'Lead recommendations waiting for review (lead queue)' },
  pipelineOpen: { source: 'pipeline', sections: LEADS_SIDE, unit: 'count', brand: NONE,
    from: 'Scored opportunities across every level (opportunity forecast)' },
  pipelineWeighted: { source: 'pipeline', sections: LEADS_SIDE, unit: 'usd_cents', brand: NONE,
    from: 'Weighted pipeline value: score x price per enrollment (opportunity forecast)' },
  enterpriseInFlight: { source: 'enterprise', sections: REVENUE, unit: 'count', brand: ENTERPRISE,
    from: 'Enterprise intakes neither signed nor lost (enterprise clients)' },
  enterpriseSigned: { source: 'enterprise', sections: REVENUE, unit: 'count', brand: ENTERPRISE,
    from: 'Enterprise intakes marked signed (enterprise clients)' },
  cashCollected30d: { source: 'payments', sections: REVENUE, unit: 'usd_cents', brand: TRAINING,
    from: 'Payments dated in the last 30 Central days, by the Cash screen rule (a membership is dated at enrollment) (revenue payments)' },
  cashNet30d: { source: 'payments', sections: REVENUE, unit: 'usd_cents', brand: TRAINING,
    from: 'Collected minus succeeded refunds, dated in the last 30 Central days by the Cash screen rule (revenue payments)' },
  mrr: { source: 'subscriptions', sections: REVENUE, unit: 'usd_cents', brand: TRAINING,
    from: 'Monthly recurring revenue, as on the Cash screen (subscription analytics)' },
  activeSubscribers: { source: 'subscriptions', sections: REVENUE, unit: 'count', brand: TRAINING,
    from: 'Active paying subscribers (subscription analytics)' },
  bookedAnnualized: { source: 'booked', sections: REVENUE, unit: 'usd_cents', brand: TRAINING,
    from: 'Collectible membership revenue x 12 (commercialization board)' },
};

/** The fields one viewer may see, in table order. Sections come from the token, never the query. */
export function visibleFields(sections: readonly string[]): FieldKey[] {
  const held = new Set(sections);
  return FIELD_KEYS.filter((k) => FIELDS[k].sections.some((s) => held.has(s)));
}

/** True when the viewer holds any section that opens a Revenue number at all. */
export function holdsAnyRevenueSection(sections: readonly string[]): boolean {
  return visibleFields(sections).length > 0;
}
