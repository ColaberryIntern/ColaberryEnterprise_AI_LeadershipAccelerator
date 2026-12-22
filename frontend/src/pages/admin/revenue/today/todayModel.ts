import { isMeasured, type RevenueSummary, type SummaryField } from '../revenueSummary';
import type { SectionKey } from '../screens';
import type { AttentionItem, Lens } from './todayApi';

/**
 * RV2.4: everything Today says, as pure functions of the summary (RV2.1) and the attention list
 * (RV2.3). No number is computed from anything else, and a number nobody measured is never shown
 * as one. The briefing is a fixed template (M0 Q7 default A): no AI writing, so it is always exact.
 */
export const usd = (cents: number): string => `${cents < 0 ? '-' : ''}$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;
const count = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/* ---------------- briefing ---------------- */

export interface Briefing { greeting: string; lead: string; start: AttentionItem | null; note: string | null; footer: string }

/** Central hour 0-23 for the greeting. */
export function centralHour(now: Date): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }).format(now));
}

export function buildBriefing(items: readonly AttentionItem[], hour: number): Briefing {
  const greeting = hour < 12 ? 'Good morning.' : hour < 17 ? 'Good afternoon.' : 'Good evening.';
  const real = items.filter((i) => i.rule !== 'couldNotCheck');
  const today = real.filter((i) => i.when === 'today');
  const week = real.filter((i) => i.when === 'week');
  const start = today[0] ?? week[0] ?? null;
  let lead: string;
  if (today.length) lead = `${plural(today.length, 'thing needs', 'things need')} you today. Start with this: ${today[0].title}.`;
  else if (week.length) lead = `Nothing needs you today. ${plural(week.length, 'thing')} to look at this week, starting with: ${week[0].title}.`;
  else lead = 'Nothing needs you today or this week.';
  const failed = items.some((i) => i.rule === 'couldNotCheck');
  return {
    greeting,
    lead,
    start,
    note: failed ? 'Some checks could not run, so this list may be incomplete. The last item says which.' : null,
    footer: 'Nothing on this page sends a message or moves money.',
  };
}

/* ---------------- lenses ---------------- */

export interface LensDef { id: Lens; label: string; systems: string; sections: readonly SectionKey[] }

/** Which sections see each lens: the same split as the backend rules (attentionConfig RULES). */
export const LENS_DEFS: readonly LensDef[] = [
  { id: 'traffic', label: 'Traffic', systems: 'Site analytics', sections: ['revenue'] },
  { id: 'leads', label: 'Leads', systems: 'Leads, Lead Queue', sections: ['revenue', 'leads', 'lead_queue'] },
  { id: 'pipeline', label: 'Pipeline', systems: 'Opportunity scores', sections: ['revenue', 'leads'] },
  { id: 'enterprise', label: 'Enterprise', systems: 'Enterprise Clients', sections: ['revenue'] },
  { id: 'cash', label: 'Cash', systems: 'PaySimple', sections: ['revenue'] },
  { id: 'refunds', label: 'Refunds', systems: 'PaySimple', sections: ['revenue'] },
  { id: 'room', label: 'Revenue Room', systems: 'All streams', sections: ['revenue'] },
];

export const visibleLenses = (held: readonly SectionKey[]): LensDef[] => LENS_DEFS.filter((l) => l.sections.some((s) => held.includes(s)));

/** The queue for a lens, in the server's order. `all` keeps everything, the could-not-check line included. */
export const filterByLens = (items: readonly AttentionItem[], lens: Lens | 'all'): AttentionItem[] =>
  (lens === 'all' ? [...items] : items.filter((i) => i.lens === lens));

export const lensCount = (items: readonly AttentionItem[], lens: Lens | 'all'): number => filterByLens(items, lens).length;

/* ---------------- money flow ---------------- */

export interface Stage { key: string; label: string; value: string; sub: string; measured: boolean; magnitude: number | null; href: string }

const valueOf = (f: SummaryField | undefined): number | null => (isMeasured(f) ? (f.unit === 'usd_cents' ? f.value / 100 : f.value) : null);
const text = (f: SummaryField | undefined): string => (isMeasured(f) ? (f.unit === 'usd_cents' ? usd(f.value) : count(f.value)) : 'Not measured');

/** The stages the viewer received, in flow order. Bar height is log-scaled so visitors and dollars fit one picture. */
export function moneyFlow(s: RevenueSummary, hrefs: Record<string, string>): { stages: Stage[]; kept: string | null; feeder: string | null; leak: string | null } {
  const f = s.fields;
  const all: Array<Omit<Stage, 'measured' | 'magnitude'> & { field: SummaryField | undefined; present: boolean }> = [
    { key: 'visitors', label: 'Visitors', value: text(f.visitors30d), sub: 'last 30 days', field: f.visitors30d, present: !!f.visitors30d, href: hrefs.traffic },
    { key: 'leads', label: 'Leads', value: text(f.leadsTotal), sub: 'all leads', field: f.leadsTotal, present: !!f.leadsTotal, href: hrefs.leads },
    { key: 'pipeline', label: 'Open pipeline', value: text(f.pipelineWeighted), sub: isMeasured(f.pipelineOpen) ? `weighted, ${plural(f.pipelineOpen.value, 'open deal')}` : 'weighted', field: f.pipelineWeighted, present: !!f.pipelineWeighted, href: hrefs.pipeline },
    { key: 'enterprise', label: 'Enterprise', value: isMeasured(f.enterpriseInFlight) ? `${count(f.enterpriseInFlight.value)} in flight` : 'Not measured', sub: isMeasured(f.enterpriseSigned) ? `${count(f.enterpriseSigned.value)} signed` : '', field: f.enterpriseInFlight, present: !!f.enterpriseInFlight, href: hrefs.enterprise },
    { key: 'collected', label: 'Collected', value: text(f.cashCollected30d), sub: 'last 30 days', field: f.cashCollected30d, present: !!f.cashCollected30d, href: hrefs.cash },
    { key: 'net', label: 'Net', value: text(f.cashNet30d), sub: 'after refunds', field: f.cashNet30d, present: !!f.cashNet30d, href: hrefs.cash },
  ];
  const stages = all.filter((x) => x.present).map(({ field, present, ...rest }) => ({ ...rest, measured: isMeasured(field), magnitude: valueOf(field) }));
  const c = f.cashCollected30d; const n = f.cashNet30d; const q = f.queuePending;
  const kept = isMeasured(c) && isMeasured(n) && c.value > 0 ? `${Math.round((n.value / c.value) * 100)}% kept` : null;
  const leak = isMeasured(c) && isMeasured(n) ? `${usd(c.value - n.value)} refunded in the last 30 days.` : null;
  const feeder = isMeasured(q) ? `${plural(q.value, 'prospect waits', 'prospects wait')} in the Lead Queue before becoming a lead.` : null;
  return { stages, kept, feeder, leak };
}

/** Bar height in px: 34 to 170, log10 of the stage against the largest; unmeasured stages sit at the floor. */
export function barHeight(magnitude: number | null, max: number): number {
  if (magnitude === null || magnitude <= 1 || max <= 1) return 34;
  return Math.max(34, Math.round((Math.log10(magnitude) / Math.log10(max)) * 170));
}

/* ---------------- KPI tiles ---------------- */

export interface Tile { key: string; label: string; value: string; sub: string; tone: '' | 'good' | 'warn' | 'bad'; href: string }

export function kpiTiles(s: RevenueSummary, items: readonly AttentionItem[] | null, hrefs: Record<string, string>): Tile[] {
  const f = s.fields;
  const tiles: Tile[] = [];
  if (f.mrr) tiles.push({ key: 'mrr', label: 'MRR', value: text(f.mrr), sub: isMeasured(f.activeSubscribers) ? plural(f.activeSubscribers.value, 'active subscriber') : 'subscribers not measured', tone: '', href: hrefs.cashSubscriptions });
  if (f.pipelineWeighted) tiles.push({ key: 'pipeline', label: 'Weighted pipeline', value: text(f.pipelineWeighted), sub: isMeasured(f.pipelineOpen) ? plural(f.pipelineOpen.value, 'open deal') : 'open deals not measured', tone: '', href: hrefs.pipeline });
  if (f.enterpriseInFlight) {
    const owed = items?.find((i) => i.rule === 'proposalOwed');
    tiles.push({ key: 'enterprise', label: 'Enterprise in flight', value: text(f.enterpriseInFlight), sub: owed ? owed.title : isMeasured(f.enterpriseSigned) ? `${count(f.enterpriseSigned.value)} signed` : '', tone: owed ? 'warn' : '', href: hrefs.enterprise });
  }
  if (f.cashNet30d) tiles.push({ key: 'net', label: 'Net collected, 30 days', value: text(f.cashNet30d), sub: 'after refunds', tone: isMeasured(f.cashNet30d) && f.cashNet30d.value > 0 ? 'good' : '', href: hrefs.cashPayments });
  if (items && f.cashNet30d) {
    const failed = items.find((i) => i.rule === 'paymentFailed');
    // No payment item means "none failed" only if every check ran; otherwise it is not known to be clear.
    const unchecked = !failed && items.some((i) => i.rule === 'couldNotCheck');
    tiles.push({
      key: 'failed', label: 'Failed payments, 7 days',
      value: failed ? (failed.moneyAtStake === null ? 'Amount unknown' : usd(failed.moneyAtStake)) : unchecked ? 'Not checked' : '$0',
      sub: failed ? failed.title : unchecked ? 'a check did not run' : 'none failed',
      tone: failed ? 'bad' : unchecked ? '' : 'good', href: hrefs.cash,
    });
  }
  return tiles;
}
