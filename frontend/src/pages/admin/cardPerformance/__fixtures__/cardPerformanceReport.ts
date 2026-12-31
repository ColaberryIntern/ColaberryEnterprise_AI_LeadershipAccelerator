import type { CardPerformance, KpiChange, KpiChangeKey } from '../../../../services/cardPerformanceApi';

const none: KpiChange = { previous: null, change_pct: null, direction: 'none' };
const KEYS: KpiChangeKey[] = ['visits', 'engaged', 'leads', 'lead_rate_pct', 'customers', 'lead_to_customer_pct', 'revenue_cents', 'roi'];

/** An empty live report: no outside visits, the shape the API returns before the first real scan. */
export function emptyReport(over: Partial<CardPerformance> = {}): CardPerformance {
  return {
    window: { days: 30, from: '2026-12-01', to: '2026-12-30', previous_from: '2026-11-01', timezone: 'America/Chicago' },
    scope: { source: null },
    source_options: [{ slug: 'printed-card', name: 'Printed card', kind: 'standing' }, { slug: 'linkedin', name: 'LinkedIn', kind: 'standing' }],
    generated_at: '2026-12-30T14:14:00.000Z',
    kpis: {
      visits: 0, unique_devices: 0, repeat_visits: 0, engaged: 0, contacts_shared: 0, leads: 0, leads_from_card: 0, leads_scanned: 0,
      lead_rate_pct: null, signups: 0, customers: 0, lead_to_customer_pct: null, avg_revenue_cents: null, revenue_cents: null,
      cost_cents: null, roi: null, roi_status: 'add_cost',
    },
    kpi_changes: Object.fromEntries(KEYS.map((k) => [k, none])) as Record<KpiChangeKey, KpiChange>,
    funnel: [{ key: 'opened', label: 'Opened the card', count: 0 }, { key: 'customer', label: 'Became a customer', count: 0 }],
    sources: [],
    totals: { visits: 0, contacts: 0, leads: 0, customers: 0, revenue_cents: null, cost_cents: null, roi: null, roi_status: 'add_cost', lead_rate_pct: null, lead_to_customer_pct: null },
    events: [],
    visits_per_day: [],
    top_actions: [],
    industries: [],
    ideas: [],
    contacts: [],
    latest_visits: [],
    excluded: { internal_sessions: 51, scanner_sessions: 7, internal_contacts: 4 },
    definitions: { customer: 'A lead with a paid enrollment.', revenue: 'Recorded enrollment payments.' },
    ...over,
  };
}

/** SP2.3: a live report with one pack, a partner source on it, and a commission recorded. Synthetic names only. */
export function packReport(): CardPerformance {
  const base = liveReport();
  return {
    ...base,
    sources: [
      ...base.sources,
      { source_id: 's3', slug: 'partner-sample-pack-a1b2c3d4', name: 'Sample Partner (Sample industry)', kind: 'standing', visits: 4, contacts: 1, leads: 1,
        customers: 1, revenue_cents: null, cost_cents: null, roi: null, roi_status: 'add_cost', lead_rate_pct: 25, lead_to_customer_pct: 100,
        demos_tried: 2, pack_slug: 'sample-pack', partner_profile_id: 'p-1' },
    ],
    packs: [{ pack_slug: 'sample-pack', industry: 'Sample industry', sources: 2, visits: 9, demos_tried: 5, contacts: 3, leads: 2, customers: 1, revenue_cents: null }],
    partners: [
      { profile_id: 'p-1', name: 'Sample Partner', pack_slug: 'sample-pack', source_slug: 'partner-sample-pack-a1b2c3d4', visits: 4, demos_tried: 2,
        contacts: 1, leads: 1, customers: 1, commission_owed_cents: 1234 },
      { profile_id: 'p-2', name: 'Second Partner', pack_slug: 'sample-pack', source_slug: 'partner-sample-pack-e5f6a7b8', visits: 0, demos_tried: 0,
        contacts: 0, leads: 0, customers: 0, commission_owed_cents: null },
    ],
    definitions: { ...base.definitions, commission: 'Commission owed is every unpaid commission recorded for a partner.' },
  };
}

/** A live report with real visits, one standing source with a cost, one with none, and one run. */
export function liveReport(): CardPerformance {
  const base = emptyReport();
  return {
    ...base,
    kpis: {
      ...base.kpis, visits: 20, unique_devices: 18, repeat_visits: 2, engaged: 12, contacts_shared: 3, leads: 4, leads_from_card: 3,
      leads_scanned: 1, lead_rate_pct: 20, signups: 1, customers: 1, lead_to_customer_pct: 25, avg_revenue_cents: 400000,
      revenue_cents: 400000, cost_cents: 50000, roi: 7, roi_status: 'ok',
    },
    kpi_changes: { ...base.kpi_changes, visits: { previous: 10, change_pct: 100, direction: 'up' }, roi: { previous: 2.5, change_pct: 180, direction: 'up' } },
    funnel: [
      { key: 'opened', label: 'Opened the card', count: 20 }, { key: 'told_ai', label: 'Told the AI about their business', count: 6 },
      { key: 'saved', label: 'Saved contact or opened Exchange', count: 5 }, { key: 'customer', label: 'Became a customer', count: 1 },
    ],
    sources: [
      { source_id: 's1', slug: 'printed-card', name: 'Printed card', kind: 'standing', visits: 15, contacts: 2, leads: 3, customers: 1,
        revenue_cents: 400000, cost_cents: 50000, roi: 7, roi_status: 'ok', lead_rate_pct: 20, lead_to_customer_pct: 33.3 },
      { source_id: 's2', slug: 'linkedin', name: 'LinkedIn', kind: 'standing', visits: 5, contacts: 0, leads: 0, customers: 0,
        revenue_cents: null, cost_cents: null, roi: null, roi_status: 'add_cost', lead_rate_pct: 0, lead_to_customer_pct: null },
    ],
    totals: { visits: 20, contacts: 2, leads: 3, customers: 1, revenue_cents: 400000, cost_cents: 50000, roi: 7, roi_status: 'ok', lead_rate_pct: 15, lead_to_customer_pct: 33.3 },
    events: [
      { source_id: 'e1', slug: 'plano-run', name: 'Plano office park run', kind: 'walk', visits: 3, contacts: 1, leads: 1, customers: 0,
        revenue_cents: null, cost_cents: 5000, roi: null, roi_status: 'no_revenue', lead_rate_pct: 33.3, lead_to_customer_pct: 0,
        city: 'Plano', starts_on: '2026-12-18', ends_on: null },
    ],
    visits_per_day: [
      { day: '2026-12-29', total: 0, leads: 0, lead_rate_pct: null, by_source: {} },
      { day: '2026-12-30', total: 20, leads: 4, lead_rate_pct: 20, by_source: { 'printed-card': 15, linkedin: 5 } },
    ],
    top_actions: [{ label: "Saved Ali's contact", count: 5 }],
    industries: [{ key: 'construction', label: 'Construction', count: 3 }],
    ideas: [{ key: 'construction.change_order_capture', label: 'Change order capture (Construction)', shown: 4, opened: 2 }],
    contacts: [{
      id: 'c1', name: 'Real Person', title: 'Owner', company: 'Acme Builders', created_at: '2026-12-30T13:00:00.000Z', source_name: 'Printed card',
      capture_method: 'card_exchange', interests: [], industry: 'Construction', status: 'new', is_lead: true, is_customer: false,
      page_sent: false, page_first_opened_at: null,
    }],
    latest_visits: [{ at: '2026-12-30T14:00:00.000Z', source_name: 'Printed card', actions: ["Saved Ali's contact"] }],
  };
}
