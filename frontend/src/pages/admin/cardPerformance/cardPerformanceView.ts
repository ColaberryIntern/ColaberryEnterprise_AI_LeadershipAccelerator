/**
 * Live report -> CardView. Pure. Missing data reads as words ("n/a", "No revenue data yet", "Add cost"), never as a
 * computed zero, and the tones come from RULES in cardPerformanceFormat.ts.
 */
import type { CardPerformance, KpiChange, RoiStatus, SourceRow } from '../../../services/cardPerformanceApi';
import {
  centralTime, changeText, count, money, moneyExact, pct, roiText, shortDate, toneOf, type ChangeView,
} from './cardPerformanceFormat';
import { lineMaxFor } from './dualAxis';
import { COMMISSION_NOTE_FALLBACK, packLabels, packLines, partnerLines } from './cardPerformancePackView';
import type { BarRow, CardView, Cell, EventLine, KpiTile, PersonLine, SourceLine } from './cardPerformanceViewTypes';

const SCANNED_KINDS = new Set(['event', 'walk', 'meeting']);
const KIND_LABEL: Record<string, EventLine['kind']> = { event: 'Event', walk: 'Run', meeting: 'Meeting' };
const NO_REVENUE = 'No revenue data yet';

const roiCell = (roi: number | null, status: RoiStatus): Cell =>
  ({ text: roiText(roi, status), tone: status === 'ok' ? toneOf('roi', roi) : 'n' });
const ratio = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) : null);

function sourceLine(s: Pick<SourceRow, 'visits' | 'leads' | 'kind' | 'lead_rate_pct' | 'lead_to_customer_pct' | 'revenue_cents' | 'roi' | 'roi_status' | 'cost_cents'>,
  id: string | null, name: string, pack = '', partner = ''): SourceLine {
  const scanned = SCANNED_KINDS.has(s.kind);
  return {
    id, name, visits: s.visits, leads: s.leads, pack, partner,
    leadRate: scanned ? { text: 'n/a', tone: 'n' } : { text: pct(s.lead_rate_pct), tone: toneOf('lead_rate', s.lead_rate_pct) },
    toCustomer: { text: pct(s.lead_to_customer_pct), tone: toneOf('lead_to_customer', s.lead_to_customer_pct) },
    revenue: money(s.revenue_cents) ?? NO_REVENUE,
    roi: roiCell(s.roi, s.roi_status),
    costCents: s.cost_cents,
  };
}

function roiChange(change: KpiChange | undefined): ChangeView {
  if (change && change.previous !== null && (change.direction === 'up' || change.direction === 'down')) {
    return { dir: change.direction, text: `${change.direction} from ${change.previous.toFixed(1)}x` };
  }
  return changeText(change, 'vs prior');
}

function rankedByRoi(r: CardPerformance): SourceRow[] {
  const all = [...r.sources, ...r.events.filter((e) => !r.sources.some((s) => s.source_id === e.source_id))];
  return all.filter((s) => s.roi_status === 'ok' && s.roi !== null).sort((a, b) => (b.roi ?? 0) - (a.roi ?? 0));
}

function kpiTiles(r: CardPerformance): KpiTile[] {
  const k = r.kpis;
  const c = r.kpi_changes;
  const step = (key: string) => r.funnel.find((f) => f.key === key)?.count ?? 0;
  const linkedin = r.sources.find((s) => s.slug === 'linkedin');
  const topSource = [...r.sources].sort((a, b) => b.visits - a.visits)[0];
  const sourceSub = linkedin ?? topSource;
  const topRevenue = [...r.sources].filter((s) => s.revenue_cents !== null).sort((a, b) => (b.revenue_cents ?? 0) - (a.revenue_cents ?? 0))[0];
  const ranked = rankedByRoi(r);
  const roiOk = k.roi_status === 'ok' && k.roi !== null;
  const roiWhy: Record<RoiStatus, string> = { ok: '', add_cost: 'Add a cost per source below', no_cost: 'Costs entered are $0', no_revenue: NO_REVENUE };
  const revenueSubs = k.revenue_cents === null
    ? [NO_REVENUE]
    : [
      k.leads ? `${money(k.revenue_cents / k.leads)} per lead` : '',
      k.visits ? `${money(k.revenue_cents / k.visits)} per visit` : '',
      topRevenue ? `${topRevenue.name}: ${money(topRevenue.revenue_cents)}` : '',
    ].filter(Boolean);
  return [
    { key: 'visits', label: 'Visits', value: count(k.visits), tone: 'n', change: changeText(c.visits, `vs prior ${r.window.days} days`),
      subs: [`${count(k.unique_devices)} unique devices`, `${count(k.repeat_visits)} repeat visits`,
        sourceSub && sourceSub.visits ? `${count(sourceSub.visits)} from ${sourceSub.name}` : ''].filter(Boolean) },
    { key: 'engaged', label: 'Engaged', value: pct(ratio(k.engaged, k.visits)), tone: 'n', change: changeText(c.engaged, 'vs prior'),
      subs: [`${count(k.engaged)} visits did something`, `${count(step('told_ai'))} told the AI their business`, `${count(step('saved'))} saved or swapped`] },
    { key: 'leads', label: 'Leads', value: count(k.leads), tone: toneOf('lead_rate', k.lead_rate_pct), change: changeText(c.leads, 'vs prior'),
      subs: [`${count(k.leads_from_card)} from the card, ${count(k.leads_scanned)} scanned`, `${pct(k.lead_rate_pct)} of visits`, `${count(k.signups)} signed up`] },
    { key: 'customers', label: 'Customers', value: count(k.customers), tone: toneOf('lead_to_customer', k.lead_to_customer_pct), change: changeText(c.customers, 'vs prior'),
      subs: [`${pct(k.lead_to_customer_pct)} of leads`, k.avg_revenue_cents === null ? NO_REVENUE : `${money(k.avg_revenue_cents)} average`] },
    { key: 'revenue', label: 'Revenue', value: money(k.revenue_cents) ?? 'n/a', tone: 'n', change: changeText(c.revenue_cents, 'vs prior'), subs: revenueSubs },
    { key: 'roi', label: 'ROI', value: roiOk ? `${(k.roi as number).toFixed(1)}x` : 'n/a', tone: roiOk ? toneOf('roi', k.roi) : 'n', change: roiChange(c.roi),
      subs: roiOk
        ? [`${money(k.revenue_cents)} revenue / ${money(k.cost_cents)} cost`,
          ranked[0] ? `Best: ${ranked[0].name} ${(ranked[0].roi as number).toFixed(1)}x` : '',
          ranked.length > 1 ? `Lowest: ${ranked[ranked.length - 1].name}` : ''].filter(Boolean)
        : [roiWhy[k.roi_status]] },
  ];
}

function takeaway(r: CardPerformance): string {
  const k = r.kpis;
  if (k.visits === 0) {
    return `No outside visits in the last ${r.window.days} days. ${count(r.excluded.internal_sessions)} build and test visits were left out.`;
  }
  const parts: string[] = [];
  if (k.roi_status === 'ok' && k.roi !== null) parts.push(`${moneyExact(k.roi)} back for every $1 spent.`);
  const v = r.kpi_changes.visits;
  const visits = (v.direction === 'up' || v.direction === 'down') && v.change_pct !== null
    ? `Visits are ${v.direction} ${Math.abs(v.change_pct)}%`
    : `${count(k.visits)} outside visits`;
  parts.push(`${visits} and lead rate is ${pct(k.lead_rate_pct)}.`);
  const weak = r.events.filter((e) => e.roi_status === 'ok' && toneOf('roi', e.roi) === 'r').sort((a, b) => (a.roi ?? 0) - (b.roi ?? 0))[0];
  if (weak) parts.push(`The ${weak.name} is the one to rethink.`);
  return parts.join(' ');
}

/** "Change order capture (Construction)" -> name plus a muted industry, as the preview shows it. */
function splitIdea(label: string): Pick<BarRow, 'label' | 'muted'> {
  const m = /^(.*) \(([^()]+)\)$/.exec(label);
  return m ? { label: m[1], muted: m[2] } : { label };
}

const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : '');

function person(c: CardPerformance['contacts'][number]): PersonLine {
  return {
    key: c.id,
    who: c.name ?? 'Name not given',
    detail: [c.title, c.company].filter(Boolean).join(', '),
    from: c.source_name ?? sentence(c.capture_method),
    industry: c.industry ?? '',
    status: c.is_customer ? 'Customer' : sentence(c.status),
  };
}

export function toCardView(r: CardPerformance): CardView {
  const labels = packLabels(r);
  return {
    mode: 'real',
    takeaway: takeaway(r),
    kpis: kpiTiles(r),
    daily: {
      labels: r.visits_per_day.map((d) => String(Number(d.day.slice(8, 10)))),
      bars: r.visits_per_day.map((d) => d.total),
      line: r.visits_per_day.map((d) => d.lead_rate_pct),
      lineMax: lineMaxFor(r.visits_per_day.map((d) => d.lead_rate_pct)),
    },
    dailyNote: 'Bars are visits (left axis); the line is the share of visits that became leads (right axis). A day with no visits has no lead rate.',
    funnel: r.funnel.map((f) => ({ label: f.label, value: f.count })),
    sources: r.sources.map((s) => sourceLine(s, s.source_id, s.demos_tried ? `${s.name} (${s.demos_tried} tried the demo)` : s.name,
      labels.packOf(s), labels.partnerOf(s))),
    total: r.sources.length ? sourceLine({ ...r.totals, kind: 'total' }, null, 'Total') : null,
    packs: packLines(r),
    partners: partnerLines(r),
    commissionNote: r.definitions.commission ?? COMMISSION_NOTE_FALLBACK,
    events: r.events.map((e) => ({
      name: e.name, kind: KIND_LABEL[e.kind] ?? 'Event', when: [shortDate(e.starts_on), e.city].filter(Boolean).join(' · '),
      visits: e.visits, leads: e.leads, customers: e.customers,
      toCustomer: { text: pct(e.lead_to_customer_pct), tone: toneOf('lead_to_customer', e.lead_to_customer_pct) },
      revenue: money(e.revenue_cents) ?? NO_REVENUE, cost: money(e.cost_cents) ?? 'Add cost', roi: roiCell(e.roi, e.roi_status),
    })),
    eventChart: {
      labels: r.events.map((e) => e.name.split(' ')[0]),
      bars: r.events.map((e) => e.leads),
      line: r.events.map((e) => e.lead_to_customer_pct),
      lineMax: lineMaxFor(r.events.map((e) => e.lead_to_customer_pct)),
    },
    industries: r.industries.map((i) => ({ label: i.label, count: i.count })),
    ideas: r.ideas.slice(0, 5).map((i) => ({ ...splitIdea(i.label), value: i.shown })),
    people: r.contacts.map(person),
    actions: r.top_actions.map((a) => ({ label: a.label, value: a.count })),
    visits: r.latest_visits.map((v, i) => ({
      key: `${v.at}-${i}`, when: centralTime(v.at), from: v.source_name ?? 'Unknown source', actions: v.actions.length ? v.actions.join('; ') : 'Opened the card',
    })),
  };
}
