import {
  actionsOf, actionLabel, humanize, ideaLabel, industryOfKey, industryOfSession, industryLabel, isInternalDomain,
} from '../cardPerformanceLabels';
import { customersByLead, eventTable, funnelSteps, ideasOf, industriesOf, leadBook, sourceRow } from '../cardPerformanceShape';
import { changeOf, ratePct, roiOf, sumKnown, zeroFillDays } from '../cardPerformanceMath';
import { shapeCardPerformance } from '../cardPerformanceReport';
import type { ContactFact, CustomerFact, RawCardReport, SessionFact, SourceFact } from '../cardPerformanceStore';

/** Card performance: the pure shaping (labels, funnel, zero-fill, exclusions, customers, ROI, industries, ideas). */
const CARD = 'src-card';
const LI = 'src-li';
const EV = 'src-ev';
const NO_PACK = { solution_pack_id: null, pack_slug: null, partner_profile_id: null };
const SOURCES: SourceFact[] = [
  { id: CARD, slug: 'printed-card', name: 'Printed business card', kind: 'standing', cost_cents: 35000, city: null, starts_on: null, ends_on: null, ...NO_PACK },
  { id: 'src-sig', slug: 'email-signature', name: 'Email signature', kind: 'standing', cost_cents: null, city: null, starts_on: null, ends_on: null, ...NO_PACK },
  { id: LI, slug: 'linkedin', name: 'LinkedIn', kind: 'standing', cost_cents: 0, city: null, starts_on: null, ends_on: null, ...NO_PACK },
  { id: 'src-old', slug: 'old-walk', name: 'Old walk', kind: 'walk', cost_cents: null, city: 'Dallas', starts_on: '2026-01-05', ends_on: null, ...NO_PACK },
  { id: EV, slug: 'summit-boston', name: 'Summit Boston', kind: 'event', cost_cents: null, city: 'Boston', starts_on: '2026-12-27', ends_on: '2026-12-28', ...NO_PACK },
];

let n = 0;
function session(over: Partial<SessionFact> = {}): SessionFact {
  n += 1;
  return {
    id: `s${n}`, source_id: CARD, created_at: `2026-12-29T15:00:${String(n % 60).padStart(2, '0')}.000Z`, day: '2026-12-29', visit_count: 1,
    lead_id: null, enrollment_id: null, signed_up: false, answered: false, selected_key: null, profile_industry: null, opportunity_keys: [], ...over,
  };
}
function contact(over: Partial<ContactFact> = {}): ContactFact {
  n += 1;
  return {
    id: `c${n}`, name: 'Dana Reyes', title: 'COO', company: 'Brightline', domain: 'brightline.example', status: 'captured', lead_id: null,
    interests: ['ai_for_business'], capture_method: 'card_photo', source_id: CARD, industry_id: null, created_at: `2026-12-29T16:00:${String(n % 60).padStart(2, '0')}.000Z`, day: '2026-12-29',
    page_sent: false, page_first_opened_at: null, card_opportunity_keys: [], ...over,
  };
}
const raw = (over: Partial<RawCardReport> = {}): RawCardReport => ({
  window: { previous_from: '2026-12-17', from: '2026-12-24', today: '2026-12-30' }, sessions: [], events: [], contacts: [], sources: SOURCES, customers: [], packs: [], partners: [], commissions: [], internalSessions: 0, scannerSessions: 0, ...over,
});
const NOW = new Date('2026-12-30T18:00:00Z');

describe('labels', () => {
  it('maps tap names to plain English, tiles by key, and drops taps that say nothing', () => {
    expect(actionLabel({ name: 'save_contact', target: null })).toBe("Saved Ali's contact");
    expect(actionLabel({ name: 'tile_open', target: 'train' })).toBe('Opened "Train your team"');
    expect(actionLabel({ name: 'tile_open', target: 'ai_training' })).toBe('Opened "Ai training"');
    expect(actionLabel({ name: 'sheet_close', target: null })).toBeNull();
    expect(actionLabel({ name: 'some_new_tap', target: null })).toBe('Some new tap');
  });
  it('a visit lists each action once, in the order first done; slider and unit switch are one action', () => {
    expect(actionsOf([
      { name: 'answer_sent', target: null }, { name: 'sheet_close', target: null }, { name: 'slider_change', target: null },
      { name: 'unit_switch', target: null }, { name: 'answer_sent', target: null },
    ])).toEqual(['Answered "What could AI do for your business?"', 'Used the savings calculator']);
  });
  it('humanizes keys and labels ideas with their industry from the library', () => {
    expect(humanize('change_order_capture')).toBe('Change order capture');
    expect(ideaLabel('construction.change_order_capture')).toBe('Change order capture (Construction)');
    expect(ideaLabel('realestate.lead_qualification')).toBe('Lead qualification (Real estate)');
    expect(ideaLabel('pet_care.grooming_slots')).toBe('Grooming slots (Pet care)');
    expect(industryLabel('services')).toBe('Professional services');
  });
  it('industry extraction: the interview profile first, then the selected idea prefix; "general" and junk are not industries', () => {
    expect(industryOfKey('construction.change_order_capture')).toBe('construction');
    expect(industryOfKey('nodot')).toBeNull();
    expect(industryOfSession({ profile_industry: 'healthcare', selected_key: 'construction.x' })).toBe('healthcare');
    expect(industryOfSession({ profile_industry: 'general', selected_key: 'construction.x' })).toBe('construction');
    expect(industryOfSession({ profile_industry: 'DROP TABLE;', selected_key: null })).toBeNull();
  });
  it('internal domains: colaberry.com and colaberry.ai (any case, subdomains), nothing else', () => {
    expect(['colaberry.com', 'COLABERRY.AI', 'mail.colaberry.com'].map(isInternalDomain)).toEqual([true, true, true]);
    expect(['notcolaberry.com', 'colaberry.co', '', null].map(isInternalDomain)).toEqual([false, false, false, false]);
  });
});

describe('zeroFillDays', () => {
  it('one row per Central day, zero-filled, split by source, across a month boundary', () => {
    const slug = new Map([[CARD, 'printed-card'], [LI, 'linkedin']]);
    const rows = zeroFillDays('2026-11-29', '2026-12-02', [
      { day: '2026-11-30', source_id: CARD }, { day: '2026-11-30', source_id: LI }, { day: '2026-12-02', source_id: CARD }, { day: '2026-10-01', source_id: CARD },
    ], slug);
    expect(rows.map((r) => [r.day, r.total])).toEqual([['2026-11-29', 0], ['2026-11-30', 2], ['2026-12-01', 0], ['2026-12-02', 1]]);
    expect(rows[1].by_source).toEqual({ 'printed-card': 1, linkedin: 1 });
  });
  it('an empty window still returns every day', () => {
    expect(zeroFillDays('2026-12-24', '2026-12-30', [], new Map())).toHaveLength(7);
  });
});

describe('ROI', () => {
  it('(revenue - cost) / cost, one decimal', () => {
    expect(roiOf(3_850_000, 215_000)).toEqual({ roi: 16.9, roi_status: 'ok' });
    expect(roiOf(0, 10_000)).toEqual({ roi: -1, roi_status: 'ok' });
  });
  it('never a figure from a missing half: no cost -> add_cost, no revenue -> no_revenue, zero cost -> no_cost', () => {
    expect(roiOf(5000, null)).toEqual({ roi: null, roi_status: 'add_cost' });
    expect(roiOf(null, 5000)).toEqual({ roi: null, roi_status: 'no_revenue' });
    expect(roiOf(5000, 0)).toEqual({ roi: null, roi_status: 'no_cost' });
    expect(roiOf(null, null)).toEqual({ roi: null, roi_status: 'add_cost' });
  });
  it('sumKnown keeps missing as missing', () => {
    expect(sumKnown([null, null])).toBeNull();
    expect(sumKnown([null, 5, 0])).toBe(5);
  });
});

describe('leads and customers', () => {
  it('leads de-duplicate by lead id across visits and contacts; a lead is credited to its first touch', () => {
    const s = session({ lead_id: 7, source_id: LI, created_at: '2026-12-29T10:00:00.000Z' });
    const exch = contact({ lead_id: 7, capture_method: 'exchange', created_at: '2026-12-29T11:00:00.000Z' });
    const scanned = contact({ lead_id: 8, capture_method: 'card_photo', source_id: CARD });
    const book = leadBook([s], [exch, scanned]);
    expect([...book.fromCard]).toEqual([7]);
    expect([...book.scanned]).toEqual([8]);
    expect(book.firstTouch.get(7)).toEqual({ source: LI, day: '2026-12-29' });
  });
  it('customer = a known lead with a paid enrollment, linked by lead id or by the visit enrollment; revenue sums recorded checkouts', () => {
    const s = session({ lead_id: 9, enrollment_id: 'enr-b' });
    const rows: CustomerFact[] = [
      { enrollment_id: 'enr-a', lead_id: 7, checkout_cents: 14900 },
      { enrollment_id: 'enr-a', lead_id: 7, checkout_cents: 14900 },
      { enrollment_id: 'enr-b', lead_id: null, checkout_cents: null },
      { enrollment_id: 'enr-c', lead_id: 999, checkout_cents: 50000 },
    ];
    const m = customersByLead(rows, [s], new Set([7, 9]));
    expect([...m]).toEqual([[7, 14900], [9, null]]);
  });
});

describe('funnel', () => {
  it('counts each step from the rows, ending in "Became a customer"', () => {
    const a = session({ answered: true });
    const b = session();
    const c = session({ signed_up: true });
    const taps = new Map([[b.id, [{ name: 'save_contact', target: null }]], [c.id, [{ name: 'answer_sent', target: null }]]]);
    const steps = funnelSteps([a, b, c], taps, 2, 3, 1);
    expect(steps.map((s) => [s.key, s.count])).toEqual([
      ['opened', 3], ['engaged', 2], ['told_ai', 2], ['saved', 1], ['shared', 2], ['lead', 3], ['signed_up', 1], ['customer', 1],
    ]);
    expect(steps[steps.length - 1].label).toBe('Became a customer');
  });
});

describe('industries and ideas', () => {
  it('industries from contacts and visits, sized by count, labeled', () => {
    const rows = industriesOf(
      [session({ profile_industry: 'construction' }), session({ selected_key: 'construction.faster_estimates' }), session({ selected_key: 'healthcare.scheduling' })],
      [contact({ industry_id: 'healthcare' }), contact({ industry_id: 'healthcare' }), contact({ industry_id: 'general' })],
    );
    expect(rows).toEqual([{ key: 'healthcare', label: 'Healthcare', count: 3 }, { key: 'construction', label: 'Construction', count: 2 }]);
  });
  it('ideas: shown once per visit or personal page, opened = visits that opened that idea', () => {
    const a = session({ opportunity_keys: ['construction.change_order_capture', 'construction.faster_estimates'], selected_key: 'construction.change_order_capture' });
    const b = session({ opportunity_keys: ['construction.change_order_capture'] });
    const taps = new Map([[a.id, [{ name: 'opportunity_open', target: 'construction.change_order_capture' }, { name: 'opportunity_open', target: 'construction.change_order_capture' }]]]);
    const rows = ideasOf([a, b], [contact({ card_opportunity_keys: ['construction.change_order_capture', 'healthcare.scheduling'] })], taps);
    expect(rows[0]).toEqual({ key: 'construction.change_order_capture', label: 'Change order capture (Construction)', shown: 3, opened: 1 });
    expect(rows.map((r) => r.key)).toEqual(['construction.change_order_capture', 'construction.faster_estimates', 'healthcare.scheduling']);
  });
});

describe('shapeCardPerformance', () => {
  it('happy path: KPIs, sources with ROI, totals, exclusions, latest visits', () => {
    const s1 = session({ visit_count: 3, lead_id: 1, answered: true, day: '2026-12-29' });
    const s2 = session({ source_id: LI, day: '2026-12-30', created_at: '2026-12-30T15:00:00.000Z' });
    const ours = contact({ domain: 'colaberry.com', lead_id: 50 });
    const scanned = contact({ lead_id: 2, capture_method: 'card_photo', industry_id: 'construction' });
    const r = shapeCardPerformance(raw({
      sessions: [s2, s1], contacts: [scanned, ours], internalSessions: 4, scannerSessions: 3,
      events: [{ session_id: s1.id, name: 'save_contact', target: null }],
      customers: [{ enrollment_id: 'e1', lead_id: 1, checkout_cents: 100_000 }, { enrollment_id: 'e2', lead_id: 50, checkout_cents: 999_999 }],
    }), 7, NOW);
    expect(r.kpis).toMatchObject({ visits: 4, unique_devices: 2, repeat_visits: 2, engaged: 1, leads: 2, leads_from_card: 1, leads_scanned: 1, customers: 1, lead_to_customer_pct: 50 });
    // Revenue only from the live customer; the internal contact's lead (50) never counts.
    expect(r.kpis.revenue_cents).toBe(100_000);
    expect(r.excluded).toEqual({ internal_sessions: 4, scanner_sessions: 3, internal_contacts: 1 });
    expect(r.contacts.map((c) => c.id)).toEqual([scanned.id]);
    const card = r.sources.find((s) => s.slug === 'printed-card');
    expect(card).toMatchObject({ visits: 3, leads: 2, customers: 1, revenue_cents: 100_000, cost_cents: 35_000, roi: 1.9, roi_status: 'ok' });
    expect(r.sources.find((s) => s.slug === 'linkedin')).toMatchObject({ visits: 1, roi_status: 'no_revenue', cost_cents: 0, roi: null });
    expect(r.sources.find((s) => s.slug === 'email-signature')).toMatchObject({ visits: 0, roi_status: 'add_cost' });
    expect(r.sources.some((s) => s.slug === 'old-walk')).toBe(false);
    expect(r.totals).toMatchObject({ visits: 4, cost_cents: 35_000, revenue_cents: 100_000, roi: 1.9 });
    expect(r.visits_per_day.map((d) => d.total)).toEqual([0, 0, 0, 0, 0, 1, 1]);
    expect(r.latest_visits).toEqual([{ at: s1.created_at, source_name: 'Printed business card', actions: ["Saved Ali's contact"] }]);
    expect(r.industries).toEqual([{ key: 'construction', label: 'Construction', count: 1 }]);
  });

  it('empty window: zeros, nulls where data is missing, every day present', () => {
    const r = shapeCardPerformance(raw(), 7, NOW);
    expect(r.kpis).toMatchObject({ visits: 0, leads: 0, customers: 0, lead_to_customer_pct: null, revenue_cents: null, roi: null, roi_status: 'no_revenue' });
    expect(r.funnel.every((f) => f.count === 0)).toBe(true);
    expect(r.visits_per_day).toHaveLength(7);
    expect(r.contacts).toEqual([]);
    expect(r.latest_visits).toEqual([]);
    expect(r.sources.map((s) => s.slug)).toEqual(['printed-card', 'email-signature', 'linkedin']);
    expect(r.events.map((e) => e.slug)).toEqual(['summit-boston']);
  });

  it('change against the previous window: facts before `from` only feed kpi_changes', () => {
    const r = shapeCardPerformance(raw({
      sessions: [
        session({ day: '2026-12-29' }), session({ day: '2026-12-29' }), session({ day: '2026-12-30', lead_id: 3 }),
        session({ day: '2026-12-20' }), session({ day: '2026-12-16' }),
      ],
    }), 7, NOW);
    expect(r.kpis.visits).toBe(3);
    expect(r.kpi_changes.visits).toEqual({ previous: 1, change_pct: 200, direction: 'up' });
    expect(r.kpi_changes.leads).toEqual({ previous: 0, change_pct: null, direction: 'up' });
    expect(r.kpi_changes.revenue_cents).toEqual({ previous: null, change_pct: null, direction: 'none' });
    expect(r.window.previous_from).toBe('2026-12-17');
  });

  it('scoped to one source: tables and KPIs cover that source only; the filter still lists every source', () => {
    const r = shapeCardPerformance(raw({ sessions: [session({ source_id: EV, day: '2026-12-27', lead_id: 4 })] }), 7, NOW, 'summit-boston');
    expect(r.scope).toEqual({ source: 'summit-boston' });
    expect(r.sources.map((s) => s.slug)).toEqual(['summit-boston']);
    expect(r.source_options.map((s) => s.slug)).toContain('printed-card');
    expect(r.kpis).toMatchObject({ visits: 1, leads: 1, lead_rate_pct: 100 });
  });
});

describe('change math', () => {
  it('previous zero: flat when both zero, up with no percent when current grew', () => {
    expect(changeOf(0, 0)).toEqual({ previous: 0, change_pct: 0, direction: 'flat' });
    expect(changeOf(5, 0)).toEqual({ previous: 0, change_pct: null, direction: 'up' });
  });
  it('normal change rounds to a whole percent, both directions; unknown either side is none', () => {
    expect(changeOf(15, 10)).toEqual({ previous: 10, change_pct: 50, direction: 'up' });
    expect(changeOf(7, 21)).toEqual({ previous: 21, change_pct: -67, direction: 'down' });
    expect(changeOf(10, 10)).toEqual({ previous: 10, change_pct: 0, direction: 'flat' });
    expect(changeOf(null, 10)).toEqual({ previous: 10, change_pct: null, direction: 'none' });
    expect(changeOf(-0.5, -1)).toEqual({ previous: -1, change_pct: 50, direction: 'up' });
  });
  it('rates: one decimal, null with no denominator', () => {
    expect(ratePct(41, 214)).toBe(19.2);
    expect(ratePct(3, 0)).toBeNull();
  });
});

describe('demos tried (SP1.3)', () => {
  it('counts the sessions of a source that started a Solution Pack demo, once each', () => {
    const pack: SourceFact = { id: 'p1', slug: 'pack-insurance-ins01', name: 'INS01 Example Harbor Insurance', kind: 'walk', cost_cents: null, city: 'Sampletown', starts_on: null, ends_on: null, ...NO_PACK };
    const sessions = [session({ source_id: 'p1' }), session({ source_id: 'p1' }), session({ source_id: 'p1' })];
    const taps = new Map([
      [sessions[0].id, [{ name: 'pack_demo_started', target: 'insurance' }, { name: 'pack_demo_message', target: 'insurance' }]],
      [sessions[1].id, [{ name: 'pack_demo_started', target: 'insurance' }]],
      [sessions[2].id, [{ name: 'save_contact', target: '' }]],
    ]);
    const row = sourceRow(pack, sessions, [], leadBook(sessions, []), new Map(), taps);
    expect(row).toMatchObject({ visits: 3, demos_tried: 2 });
    expect(sourceRow(pack, sessions, [], leadBook(sessions, []), new Map()).demos_tried).toBe(0);
  });
});

describe('events and runs table', () => {
  it('events, runs and meetings with activity or dated in the window, sorted by leads, with city and dates', () => {
    const walk: SourceFact = { id: 'w1', slug: 'walk-deep-ellum', name: 'Walk: Deep Ellum', kind: 'walk', cost_cents: 2000, city: 'Dallas', starts_on: '2026-12-29', ends_on: null, ...NO_PACK };
    const sources = [...SOURCES, walk];
    const sessions = [session({ source_id: 'w1', lead_id: 10 }), session({ source_id: 'w1', lead_id: 11 }), session({ source_id: EV })];
    const book = leadBook(sessions, []);
    const rows = sources.map((s) => sourceRow(s, sessions, [], book, new Map([[10, 50_000]])));
    const ev = eventTable(rows, sources, '2026-12-24', '2026-12-30');
    expect(ev.map((e) => [e.slug, e.leads, e.visits])).toEqual([['walk-deep-ellum', 2, 2], ['summit-boston', 0, 1]]);
    expect(ev[0]).toMatchObject({ city: 'Dallas', starts_on: '2026-12-29', customers: 1, revenue_cents: 50_000, roi: 24, roi_status: 'ok', lead_rate_pct: 100, lead_to_customer_pct: 50 });
    // The January walk has no activity and is dated outside the window.
    expect(ev.some((e) => e.slug === 'old-walk')).toBe(false);
  });
});
