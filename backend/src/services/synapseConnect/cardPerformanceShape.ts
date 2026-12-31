import type { CountRow, EventRow, FunnelStep, IdeaRow, IndustryRow, Kpis, SourceRow, SourceTotals } from './cardPerformanceTypes';
import type { ContactFact, CustomerFact, EventFact, SessionFact, SourceFact } from './cardPerformanceStore';
import { actionsOf, cleanIndustry, ideaLabel, industryLabel, industryOfSession, type TapFact } from './cardPerformanceLabels';
import { ratePct, roiOf, sumKnown } from './cardPerformanceMath';

/**
 * Pure shaping pieces for the card performance page (no I/O, no clock), assembled by cardPerformanceReport.ts.
 *
 * Definitions the page relies on:
 * - unique devices = card sessions (no fingerprint, by consent); visits = sum of visit_count; repeat = visits - sessions.
 * - leads = distinct lead ids from card visits plus every contact Ali captured or exchanged; "from the card" are the
 *   visit and exchange leads, "scanned" the rest. A lead is credited to the source (and day) of its FIRST touch.
 * - lead rate = leads / visits. Customers and revenue: CUSTOMER_SQL in cardPerformanceStore.ts.
 * - ROI = (revenue - cost) / cost, only when both are known and cost > 0 (cardPerformanceMath.roiOf).
 */
export const EXCHANGE_METHODS: readonly string[] = ['exchange', 'exchange_photo'];
export const EVENT_KINDS: readonly string[] = ['event', 'walk', 'meeting'];
export const TOP_ACTIONS = 9;
export const TOP_IDEAS = 8;
export const TOP_INDUSTRIES = 24;
/** The server-recorded event a Solution Pack demo start writes (solutionPacks/packDemoStore.ts). */
export const PACK_DEMO_STARTED = 'pack_demo_started';

export const CUSTOMER_DEFINITION = 'A lead whose enrollment carries a payment our app checkout recorded (a PaySimple payment id on the enrollment or its subscription). Test payments never count.';
export const REVENUE_DEFINITION = 'The checkout amounts our app recorded for those customers. Monthly renewals are not itemized yet, so this is a floor.';

export type Taps = ReadonlyMap<string, TapFact[]>;

export function tapsBySession(events: readonly EventFact[]): Map<string, TapFact[]> {
  const m = new Map<string, TapFact[]>();
  for (const e of events) {
    const list = m.get(e.session_id) ?? [];
    list.push({ name: e.name, target: e.target });
    m.set(e.session_id, list);
  }
  return m;
}

const has = (taps: readonly TapFact[] | undefined, names: readonly string[]): boolean => (taps ?? []).some((t) => names.includes(t.name));

export interface LeadBook {
  fromCard: Set<number>;
  scanned: Set<number>;
  /** lead id -> source id and Central day of its first touch. */
  firstTouch: Map<number, { source: string; day: string }>;
}

/** Leads from card visits and from every live contact, de-duplicated by lead id, each credited to its first touch. */
export function leadBook(sessions: readonly SessionFact[], contacts: readonly ContactFact[]): LeadBook {
  const fromCard = new Set<number>();
  const scanned = new Set<number>();
  const first = new Map<number, { at: string; source: string; day: string }>();
  const touch = (lead: number, at: string, source: string, day: string): void => {
    const cur = first.get(lead);
    if (!cur || at < cur.at) first.set(lead, { at, source, day });
  };
  for (const s of sessions) if (s.lead_id !== null) { fromCard.add(s.lead_id); touch(s.lead_id, s.created_at, s.source_id, s.day); }
  for (const c of contacts) if (c.lead_id !== null && EXCHANGE_METHODS.includes(c.capture_method)) { fromCard.add(c.lead_id); touch(c.lead_id, c.created_at, c.source_id, c.day); }
  for (const c of contacts) if (c.lead_id !== null && !fromCard.has(c.lead_id)) { scanned.add(c.lead_id); touch(c.lead_id, c.created_at, c.source_id, c.day); }
  return { fromCard, scanned, firstTouch: new Map([...first].map(([k, v]) => [k, { source: v.source, day: v.day }])) };
}

/** Customers keyed by lead (only leads in the book count), with the checkout cents the app recorded (null if none). */
export function customersByLead(customers: readonly CustomerFact[], sessions: readonly SessionFact[], leads: ReadonlySet<number>): Map<number, number | null> {
  const leadOfEnrollment = new Map<string, number>();
  for (const s of sessions) if (s.enrollment_id && s.lead_id !== null) leadOfEnrollment.set(s.enrollment_id, s.lead_id);
  const out = new Map<number, number | null>();
  const seen = new Set<string>();
  for (const c of customers) {
    if (seen.has(c.enrollment_id)) continue;
    seen.add(c.enrollment_id);
    const lead = c.lead_id !== null && leads.has(c.lead_id) ? c.lead_id : leadOfEnrollment.get(c.enrollment_id);
    if (lead === undefined || !leads.has(lead)) continue;
    const prev = out.has(lead) ? out.get(lead) ?? null : null;
    out.set(lead, c.checkout_cents === null ? prev : (prev ?? 0) + c.checkout_cents);
  }
  return out;
}

export function funnelSteps(sessions: readonly SessionFact[], taps: Taps, shared: number, leads: number, customers: number): FunnelStep[] {
  return [
    { key: 'opened', label: 'Opened the card', count: sessions.length },
    { key: 'engaged', label: 'Did something on it', count: sessions.filter((s) => (taps.get(s.id) ?? []).length > 0).length },
    { key: 'told_ai', label: 'Told the AI about their business', count: sessions.filter((s) => s.answered || has(taps.get(s.id), ['answer_sent'])).length },
    { key: 'saved', label: 'Saved contact or opened Exchange', count: sessions.filter((s) => has(taps.get(s.id), ['save_contact', 'exchange_open'])).length },
    { key: 'shared', label: 'Shared their details', count: shared },
    { key: 'lead', label: 'Became a lead', count: leads },
    { key: 'signed_up', label: 'Signed up', count: sessions.filter((s) => s.signed_up).length },
    { key: 'customer', label: 'Became a customer', count: customers },
  ];
}

export function topActions(sessions: readonly SessionFact[], taps: Taps): CountRow[] {
  const counts = new Map<string, number>();
  for (const s of sessions) for (const a of actionsOf(taps.get(s.id) ?? [])) counts.set(a, (counts.get(a) ?? 0) + 1);
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, TOP_ACTIONS);
}

export function industriesOf(sessions: readonly SessionFact[], contacts: readonly ContactFact[]): IndustryRow[] {
  const counts = new Map<string, number>();
  const add = (id: string | null): void => { if (id) counts.set(id, (counts.get(id) ?? 0) + 1); };
  sessions.forEach((s) => add(industryOfSession(s)));
  contacts.forEach((c) => add(cleanIndustry(c.industry_id)));
  return [...counts].map(([key, count]) => ({ key, label: industryLabel(key), count })).sort((a, b) => b.count - a.count).slice(0, TOP_INDUSTRIES);
}

/** Ideas shown to people (each visit or personal page counts a key once) and how many visits opened each. */
export function ideasOf(sessions: readonly SessionFact[], contacts: readonly ContactFact[], taps: Taps): IdeaRow[] {
  const shown = new Map<string, number>();
  const opened = new Map<string, number>();
  const bump = (m: Map<string, number>, keys: Iterable<string>): void => { for (const k of new Set(keys)) if (k) m.set(k, (m.get(k) ?? 0) + 1); };
  for (const s of sessions) {
    bump(shown, [...s.opportunity_keys, ...(s.selected_key ? [s.selected_key] : [])]);
    bump(opened, (taps.get(s.id) ?? []).filter((t) => t.name === 'opportunity_open' && t.target).map((t) => t.target as string));
  }
  for (const c of contacts) bump(shown, c.card_opportunity_keys);
  const keys = new Set([...shown.keys(), ...opened.keys()]);
  return [...keys].map((key) => ({ key, label: ideaLabel(key), shown: shown.get(key) ?? 0, opened: opened.get(key) ?? 0 }))
    .sort((a, b) => b.shown - a.shown || b.opened - a.opened).slice(0, TOP_IDEAS);
}

/** Everything the source and event tables need, one row per source (unfiltered). */
export function sourceRow(src: SourceFact, sessions: readonly SessionFact[], contacts: readonly ContactFact[], book: LeadBook, cust: Map<number, number | null>,
  taps: Taps = new Map()): SourceRow {
  const leads = [...book.firstTouch].filter(([, t]) => t.source === src.id).map(([l]) => l);
  const custLeads = leads.filter((l) => cust.has(l));
  const revenue = custLeads.length ? sumKnown(custLeads.map((l) => cust.get(l) ?? null)) : null;
  const mine = sessions.filter((s) => s.source_id === src.id);
  const visits = mine.reduce((a, s) => a + s.visit_count, 0);
  return {
    source_id: src.id, slug: src.slug, name: src.name, kind: src.kind, visits,
    contacts: contacts.filter((c) => c.source_id === src.id).length,
    leads: leads.length, customers: custLeads.length, revenue_cents: revenue, cost_cents: src.cost_cents, ...roiOf(revenue, src.cost_cents),
    lead_rate_pct: ratePct(leads.length, visits), lead_to_customer_pct: ratePct(custLeads.length, leads.length),
    demos_tried: mine.filter((s) => has(taps.get(s.id), [PACK_DEMO_STARTED])).length,
    pack_slug: src.pack_slug, partner_profile_id: src.partner_profile_id,
  };
}

const active = (r: SourceRow): boolean => r.visits > 0 || r.contacts > 0 || r.leads > 0;

/** The "where visits come from" table: sources with activity, the standing ones, and any with a cost entered. */
export function sourceTable(rows: readonly SourceRow[]): SourceRow[] {
  return rows.filter((r) => active(r) || r.cost_cents !== null || r.kind === 'standing');
}

/** The events and runs table: events, runs (walks) and meetings with activity in the window or dated inside it, by leads. */
export function eventTable(rows: readonly SourceRow[], sources: readonly SourceFact[], from: string, today: string): EventRow[] {
  const byId = new Map(sources.map((s) => [s.id, s]));
  return rows.filter((r) => EVENT_KINDS.includes(r.kind)).flatMap((r) => {
    const s = byId.get(r.source_id);
    const dated = !!s?.starts_on && s.starts_on <= today && (s.ends_on ?? s.starts_on) >= from;
    return active(r) || dated ? [{ ...r, city: s?.city ?? null, starts_on: s?.starts_on ?? null, ends_on: s?.ends_on ?? null }] : [];
  }).sort((a, b) => b.leads - a.leads || b.visits - a.visits);
}

export function totalsOf(rows: readonly SourceRow[]): SourceTotals {
  const revenue = sumKnown(rows.map((r) => r.revenue_cents));
  const cost = sumKnown(rows.map((r) => r.cost_cents));
  const sum = (k: 'visits' | 'contacts' | 'leads' | 'customers'): number => rows.reduce((a, r) => a + r[k], 0);
  return {
    visits: sum('visits'), contacts: sum('contacts'), leads: sum('leads'), customers: sum('customers'), revenue_cents: revenue, cost_cents: cost,
    ...roiOf(revenue, cost), lead_rate_pct: ratePct(sum('leads'), sum('visits')), lead_to_customer_pct: ratePct(sum('customers'), sum('leads')),
  };
}

export interface Core { book: LeadBook; leads: Set<number>; cust: Map<number, number | null>; funnel: FunnelStep[]; rows: SourceRow[]; kpis: Kpis }

/** The numbers for one window: lead book, customers, funnel, per-source rows and KPIs. Sources are the scoped set. */
export function coreOf(sessions: readonly SessionFact[], contacts: readonly ContactFact[], customers: readonly CustomerFact[], sources: readonly SourceFact[], taps: Taps): Core {
  const book = leadBook(sessions, contacts);
  const leads = new Set([...book.fromCard, ...book.scanned]);
  const cust = customersByLead(customers, sessions, leads);
  const shared = contacts.filter((c) => EXCHANGE_METHODS.includes(c.capture_method)).length;
  const funnel = funnelSteps(sessions, taps, shared, leads.size, cust.size);
  const rows = sources.map((s) => sourceRow(s, sessions, contacts, book, cust, taps));
  const totals = totalsOf(sourceTable(rows));
  const visits = sessions.reduce((a, s) => a + s.visit_count, 0);
  const revenue = cust.size ? sumKnown([...cust.values()]) : null;
  const kpis: Kpis = {
    visits, unique_devices: sessions.length, repeat_visits: visits - sessions.length, engaged: funnel[1].count, contacts_shared: shared,
    leads: leads.size, leads_from_card: book.fromCard.size, leads_scanned: book.scanned.size, lead_rate_pct: ratePct(leads.size, visits),
    signups: funnel[6].count, customers: cust.size, lead_to_customer_pct: ratePct(cust.size, leads.size),
    avg_revenue_cents: revenue !== null && cust.size ? Math.round(revenue / cust.size) : null,
    revenue_cents: revenue, cost_cents: totals.cost_cents, ...roiOf(revenue, totals.cost_cents),
  };
  return { book, leads, cust, funnel, rows, kpis };
}
