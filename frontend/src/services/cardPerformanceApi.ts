import api from '../utils/api';

/**
 * Card performance (Ali's /ali business card) admin API client. Mirrors the contract in
 * backend/src/services/synapseConnect/cardPerformanceTypes.ts; the backend validates every response against it.
 * Money is in cents. A null figure means "we do not have the data", never zero.
 * Every call is `quiet`: the page shows its own error state, so the global toast must not fire on top of it.
 */
export const CARD_PERFORMANCE_DAYS = [7, 30, 90] as const;
export type CardPerformanceDays = (typeof CARD_PERFORMANCE_DAYS)[number];

export type RoiStatus = 'ok' | 'add_cost' | 'no_cost' | 'no_revenue';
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
  lead_rate_pct: number | null;
  signups: number;
  customers: number;
  lead_to_customer_pct: number | null;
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
  /** SP1.3: visits that started a Solution Pack demo (pack codes); absent on older servers. */
  demos_tried?: number;
  /** SP2.3: the Solution Pack this source lands on, and the referral partner it belongs to (null = neither); absent on older servers. */
  pack_slug?: string | null;
  partner_profile_id?: string | null;
}

/** SP2.3: one Solution Pack's funnel in the window (a cut across sources: a card visit that opened the pack counts here too). */
export interface PackRow {
  pack_slug: string;
  industry: string;
  sources: number;
  visits: number;
  demos_tried: number;
  contacts: number;
  leads: number;
  customers: number;
  revenue_cents: number | null;
}

/** SP2.3: one referral partner's source for one pack. Commission owed is unpaid and all time; null = nothing recorded. */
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
  commission_owed_cents: number | null;
}

export interface EventRow extends SourceRow { city: string | null; starts_on: string | null; ends_on: string | null }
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
  scope: { source: string | null };
  source_options: SourceOption[];
  generated_at: string;
  kpis: Kpis;
  kpi_changes: Record<KpiChangeKey, KpiChange>;
  funnel: FunnelStep[];
  sources: SourceRow[];
  totals: SourceTotals;
  /** SP2.3; absent on older servers. */
  packs?: PackRow[];
  partners?: PartnerRow[];
  events: EventRow[];
  visits_per_day: DayRow[];
  top_actions: CountRow[];
  industries: IndustryRow[];
  ideas: IdeaRow[];
  contacts: ContactRow[];
  latest_visits: VisitRow[];
  excluded: { internal_sessions: number; scanner_sessions: number; internal_contacts: number };
  definitions: { customer: string; revenue: string; commission?: string };
}

const BASE = '/api/admin/connect';

export async function getCardPerformance(days: CardPerformanceDays, source: string | null): Promise<CardPerformance> {
  const params: Record<string, string> = { days: String(days) };
  if (source) params.source = source;
  return (await api.get(`${BASE}/card-performance`, { params, quiet: true })).data;
}

/** Idempotent: setting the same cost twice leaves the same row. */
export async function setSourceCost(sourceId: string, costCents: number): Promise<{ source_id: string; cost_cents: number }> {
  return (await api.patch(`${BASE}/sources/${encodeURIComponent(sourceId)}/cost`, { cost_cents: costCents }, { quiet: true })).data;
}
