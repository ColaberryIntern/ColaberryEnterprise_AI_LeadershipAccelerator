import type { CardPerformance, CardPerformanceDays, ContactRow, KpiChange, KpiChangeKey, Kpis, VisitRow } from './cardPerformanceTypes';
import type { RawCardReport } from './cardPerformanceStore';
import { actionsOf, cleanIndustry, industryLabel, isInternalDomain } from './cardPerformanceLabels';
import { changeOf, zeroFillDays } from './cardPerformanceMath';
import {
  CUSTOMER_DEFINITION, REVENUE_DEFINITION, coreOf, eventTable, ideasOf, industriesOf, sourceTable, tapsBySession, topActions, totalsOf,
} from './cardPerformanceShape';
import { COMMISSION_DEFINITION, packRows, partnerRows, type PackInputs } from './cardPerformancePacks';

/**
 * Assembles the whole card performance report from raw rows (pure; `now` is only stamped as generated_at).
 *
 * The rows cover two windows of the same length: facts dated `previous_from <= day < from` are the previous window
 * and only feed `kpi_changes`; everything else on the page is the current window. Internal-domain contacts are dropped
 * here (and counted in `excluded`); internal sessions never reach this function (cardPerformanceStore).
 */
export const CONTACTS_SHOWN = 50;
export const VISITS_SHOWN = 15;
const CHANGE_KEYS: readonly KpiChangeKey[] = ['visits', 'engaged', 'leads', 'lead_rate_pct', 'customers', 'lead_to_customer_pct', 'revenue_cents', 'roi'];

export function kpiChanges(current: Kpis, previous: Kpis): Record<KpiChangeKey, KpiChange> {
  return Object.fromEntries(CHANGE_KEYS.map((k) => [k, changeOf(current[k], previous[k])])) as Record<KpiChangeKey, KpiChange>;
}

export function shapeCardPerformance(raw: RawCardReport, days: CardPerformanceDays, now: Date, scopeSlug: string | null = null): CardPerformance {
  const { from, today, previous_from: previousFrom } = raw.window;
  const inCurrent = (d: { day: string }): boolean => d.day >= from;
  const inPrevious = (d: { day: string }): boolean => d.day >= previousFrom && d.day < from;
  const liveContacts = raw.contacts.filter((c) => !isInternalDomain(c.domain));
  const sessions = raw.sessions.filter(inCurrent);
  const contacts = liveContacts.filter(inCurrent);
  const scoped = scopeSlug ? raw.sources.filter((s) => s.slug === scopeSlug) : raw.sources;
  const taps = tapsBySession(raw.events);
  const core = coreOf(sessions, contacts, raw.customers, scoped, taps);
  const prev = coreOf(raw.sessions.filter(inPrevious), liveContacts.filter(inPrevious), raw.customers, scoped, taps);

  const sources = sourceTable(core.rows);
  const nameById = new Map(raw.sources.map((s) => [s.id, s.name]));
  const contactRows: ContactRow[] = contacts.slice(0, CONTACTS_SHOWN).map((c) => {
    const industry = cleanIndustry(c.industry_id);
    return {
      id: c.id, name: c.name, title: c.title, company: c.company, created_at: c.created_at, source_name: nameById.get(c.source_id) ?? null,
      capture_method: c.capture_method, interests: Array.isArray(c.interests) ? c.interests.filter((x): x is string => typeof x === 'string') : [],
      industry: industry ? industryLabel(industry) : null, status: c.status, is_lead: c.lead_id !== null,
      is_customer: c.lead_id !== null && core.cust.has(c.lead_id), page_sent: c.page_sent, page_first_opened_at: c.page_first_opened_at,
    };
  });
  const latest: VisitRow[] = sessions
    .map((s) => ({ at: s.created_at, source_name: nameById.get(s.source_id) ?? null, actions: actionsOf(taps.get(s.id) ?? []) }))
    .filter((v) => v.actions.length > 0).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, VISITS_SHOWN);
  const leadDays = [...core.book.firstTouch.values()].map((t) => t.day);
  const packInputs: PackInputs = { sessions, contacts, taps, book: core.book, cust: core.cust };

  return {
    window: { days, from, to: today, previous_from: previousFrom, timezone: 'America/Chicago' },
    scope: { source: scopeSlug },
    source_options: raw.sources.map((s) => ({ slug: s.slug, name: s.name, kind: s.kind })),
    generated_at: now.toISOString(),
    kpis: core.kpis,
    kpi_changes: kpiChanges(core.kpis, prev.kpis),
    funnel: core.funnel,
    sources,
    totals: totalsOf(sources),
    packs: packRows(raw.packs, scoped, packInputs, scopeSlug !== null),
    partners: partnerRows(scoped, raw.sources, raw.partners, raw.commissions, packInputs),
    events: eventTable(core.rows, raw.sources, from, today),
    visits_per_day: zeroFillDays(from, today, sessions, new Map(raw.sources.map((s) => [s.id, s.slug])), leadDays),
    top_actions: topActions(sessions, taps),
    industries: industriesOf(sessions, contacts),
    ideas: ideasOf(sessions, contacts, taps),
    contacts: contactRows,
    latest_visits: latest,
    excluded: { internal_sessions: raw.internalSessions, scanner_sessions: raw.scannerSessions, internal_contacts: raw.contacts.filter(inCurrent).length - contacts.length },
    definitions: { customer: CUSTOMER_DEFINITION, revenue: REVENUE_DEFINITION, commission: COMMISSION_DEFINITION },
  };
}
