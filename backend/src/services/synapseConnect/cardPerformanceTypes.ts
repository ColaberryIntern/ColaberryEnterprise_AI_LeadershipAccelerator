/**
 * The card performance report's contract (GET /api/admin/connect/card-performance). Shaped by cardPerformanceShape.ts
 * from the rows cardPerformanceStore.ts reads; the route validates the response against CardPerformanceResponse.
 * The frontend mirrors these types in frontend/src/services/cardPerformanceApi.ts.
 *
 * Money is in cents. A null figure means "we do not have the data", never zero (see roiStatus).
 */
export const CARD_PERFORMANCE_DAYS = [7, 30, 90] as const;
export type CardPerformanceDays = (typeof CARD_PERFORMANCE_DAYS)[number];

/** Why a ROI figure is (or is not) shown: add_cost = no cost entered; no_cost = cost is 0; no_revenue = no customers' revenue. */
export type RoiStatus = 'ok' | 'add_cost' | 'no_cost' | 'no_revenue';

/** Change against the previous window of the same length (cardPerformanceMath.changeOf). */
export interface KpiChange { previous: number | null; change_pct: number | null; direction: 'up' | 'down' | 'flat' | 'none' }
export type KpiChangeKey = 'visits' | 'engaged' | 'leads' | 'lead_rate_pct' | 'customers' | 'lead_to_customer_pct' | 'revenue_cents' | 'roi';

export interface Kpis {
  visits: number;
  unique_devices: number;
  repeat_visits: number;
  engaged: number;
  contacts_shared: number;
  leads: number;
  leads_from_card: number;
  leads_scanned: number;
  /** leads / visits x 100, one decimal; null with no visits. */
  lead_rate_pct: number | null;
  signups: number;
  customers: number;
  /** customers / leads x 100, one decimal; null with no leads. */
  lead_to_customer_pct: number | null;
  /** revenue / customers, null without revenue. */
  avg_revenue_cents: number | null;
  revenue_cents: number | null;
  cost_cents: number | null;
  roi: number | null;
  roi_status: RoiStatus;
}

export interface FunnelStep { key: string; label: string; count: number }

export interface SourceRow {
  source_id: string;
  slug: string;
  name: string;
  kind: string;
  visits: number;
  contacts: number;
  leads: number;
  customers: number;
  revenue_cents: number | null;
  cost_cents: number | null;
  roi: number | null;
  roi_status: RoiStatus;
  lead_rate_pct: number | null;
  lead_to_customer_pct: number | null;
  /** SP1.3: visits on this source that started a Solution Pack demo (a pack_demo_started event). */
  demos_tried: number;
  /** SP2.3: the Solution Pack this source's code lands on (field_lead_sources.solution_pack_id), or null for a card source. */
  pack_slug: string | null;
  /** SP2.3: the referral partner (alumni_referral_profiles.id) this source belongs to, or null. */
  partner_profile_id: string | null;
}

/**
 * SP2.3: one Solution Pack's funnel in the window. A cut across sources, not a partition: a card visit that opened the
 * pack also stays on the card's source row. See cardPerformancePacks.ts for each step's definition.
 */
export interface PackRow {
  pack_slug: string;
  /** The pack's industry label (solution_packs.industry). */
  industry: string;
  /** How many sources (codes) land on this pack, in the report's scope. */
  sources: number;
  visits: number;
  demos_tried: number;
  contacts: number;
  leads: number;
  customers: number;
  revenue_cents: number | null;
}

/** SP2.3: one referral partner's source for one pack (a partner has one source per pack). */
export interface PartnerRow {
  profile_id: string;
  name: string;
  pack_slug: string;
  source_slug: string;
  visits: number;
  demos_tried: number;
  contacts: number;
  leads: number;
  customers: number;
  /** Unpaid commission recorded for this partner on this pack, all time (not the window). null = nothing recorded. */
  commission_owed_cents: number | null;
}

/** One event (kind event), run (kind walk) or meeting, with its own dates and city. */
export interface EventRow extends SourceRow {
  city: string | null;
  starts_on: string | null;
  ends_on: string | null;
}

export interface SourceOption { slug: string; name: string; kind: string }

export interface SourceTotals {
  visits: number; contacts: number; leads: number; customers: number;
  revenue_cents: number | null; cost_cents: number | null; roi: number | null; roi_status: RoiStatus;
  lead_rate_pct: number | null; lead_to_customer_pct: number | null;
}

export interface DayRow { day: string; total: number; leads: number; lead_rate_pct: number | null; by_source: Record<string, number> }
export interface CountRow { label: string; count: number }
export interface IndustryRow { key: string; label: string; count: number }
export interface IdeaRow { key: string; label: string; shown: number; opened: number }

export interface ContactRow {
  id: string;
  name: string | null;
  title: string | null;
  company: string | null;
  created_at: string;
  source_name: string | null;
  capture_method: string;
  interests: string[];
  industry: string | null;
  status: string;
  is_lead: boolean;
  is_customer: boolean;
  page_sent: boolean;
  page_first_opened_at: string | null;
}

export interface VisitRow { at: string; source_name: string | null; actions: string[] }

export interface CardPerformance {
  window: { days: CardPerformanceDays; from: string; to: string; previous_from: string; timezone: 'America/Chicago' };
  /** What the report is scoped to: one source by slug, or every source (null). The one place a later owner scope joins. */
  scope: { source: string | null };
  /** Every source, for the page's filter (not scoped). */
  source_options: SourceOption[];
  generated_at: string;
  kpis: Kpis;
  kpi_changes: Record<KpiChangeKey, KpiChange>;
  funnel: FunnelStep[];
  sources: SourceRow[];
  totals: SourceTotals;
  /** SP2.3: by Solution Pack (live packs, plus any pack with a source or activity in scope). */
  packs: PackRow[];
  /** SP2.3: by referral partner source. */
  partners: PartnerRow[];
  events: EventRow[];
  visits_per_day: DayRow[];
  top_actions: CountRow[];
  industries: IndustryRow[];
  ideas: IdeaRow[];
  contacts: ContactRow[];
  latest_visits: VisitRow[];
  /** Left out of every number above: our own sessions, email link scanners and bots (not also internal), our own contacts. */
  excluded: { internal_sessions: number; scanner_sessions: number; internal_contacts: number };
  /** Plain sentences for the page: how customers and revenue are defined, and what is not known. */
  definitions: { customer: string; revenue: string; commission: string };
}
