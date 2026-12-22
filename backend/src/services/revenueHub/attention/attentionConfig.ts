/**
 * RV2.3: the Needs-attention rules (spec section 3), as configuration.
 *
 * Thresholds live here and nowhere else; each rule's lens, timing, sections, link and sources are
 * declared once, so the engine, the endpoint's section filter and the tests read the same table.
 *
 * Four rules are adapted to what the data actually records (assumptions A11 to A14, logged in the
 * run's execution contract). Each title says what was measured, never more:
 *  - proposalOwed: no "options accepted" signal exists, so it fires on options SENT N working days
 *    ago with no proposal yet (A11);
 *  - paymentFailed: read from the PaySimple charge ledger (paysimple_charges, scheduled and
 *    checkout charges alike), not the checkout flag, so the title says "payments", not "recurring" (A12);
 *  - refundStuck: no refund-request queue exists; a refund still `pending` after N minutes is an
 *    issuance that never finished (A13);
 *  - highIntentUntouched: last contact is the latest of last_contacted_at, a human activity and an
 *    outbound message that actually went out (sent, delivered, opened or clicked) (A14).
 */
import type { SectionKey } from '../../access/mgmtRoles';

export const RULE_KEYS = [
  'proposalOwed', 'paymentFailed', 'refundStuck', 'stallingDeals', 'highIntentUntouched',
  'waitingForReview', 'leakyPage', 'renewalsDue', 'cannotBeMeasured',
] as const;
export type RuleKey = typeof RULE_KEYS[number];

export const LENSES = ['traffic', 'leads', 'pipeline', 'enterprise', 'cash', 'refunds', 'room'] as const;
export type Lens = typeof LENSES[number];
export type When = 'today' | 'week';

export const THRESHOLDS = {
  proposalOwedWorkdays: 2,
  paymentFailedDays: 7,
  refundStuckMinutes: 15,
  stallRiskLevels: ['high'] as readonly string[],
  hotTemperatures: ['hot'] as readonly string[],
  untouchedHours: 48,
  reviewMinScore: 80,
  leakyFunnelDays: 30,
  leakyTopFraction: 1 / 3,
  leakyMaxBookRate: 0.01,
  /** Values above 45 have no effect: subscriptionAnalyticsService only lists payments due within 45 days. */
  renewalsWithinDays: 45,
} as const;
export type Thresholds = typeof THRESHOLDS;

export interface RuleMeta {
  lens: Lens;
  when: When;
  sections: readonly SectionKey[];
  /** Where the item takes you when it has several subjects. */
  href: string;
  sources: readonly string[];
}

const REVENUE: readonly SectionKey[] = ['revenue'];
const LEADS_SIDE: readonly SectionKey[] = ['revenue', 'leads'];

export const RULES: Record<RuleKey, RuleMeta> = {
  proposalOwed: { lens: 'enterprise', when: 'today', sections: REVENUE, href: '/admin/enterprise-clients', sources: ['Enterprise Clients'] },
  paymentFailed: { lens: 'cash', when: 'today', sections: REVENUE, href: '/admin/revenue/cash', sources: ['PaySimple charges'] },
  refundStuck: { lens: 'refunds', when: 'today', sections: REVENUE, href: '/admin/refunds', sources: ['Refunds (PaySimple)'] },
  stallingDeals: { lens: 'pipeline', when: 'today', sections: LEADS_SIDE, href: '/admin/opportunities?tab=at_risk', sources: ['Opportunity scores'] },
  highIntentUntouched: { lens: 'leads', when: 'week', sections: LEADS_SIDE, href: '/admin/leads', sources: ['Leads', 'Activities', 'Communication logs'] },
  waitingForReview: { lens: 'leads', when: 'week', sections: ['lead_queue'], href: '/admin/lead-queue', sources: ['Lead Queue'] },
  leakyPage: { lens: 'traffic', when: 'week', sections: REVENUE, href: '/admin/funnel', sources: ['Site analytics', 'Strategy calls'] },
  renewalsDue: { lens: 'cash', when: 'week', sections: REVENUE, href: '/admin/revenue/cash', sources: ['Subscriptions (PaySimple)'] },
  cannotBeMeasured: { lens: 'room', when: 'week', sections: REVENUE, href: '/admin/revenue-room', sources: ['Revenue Room'] },
};

/** The rules one viewer may see, in table order. Sections come from the token. */
export function visibleRules(sections: readonly string[]): RuleKey[] {
  const held = new Set(sections);
  return RULE_KEYS.filter((k) => RULES[k].sections.some((s) => held.has(s)));
}
