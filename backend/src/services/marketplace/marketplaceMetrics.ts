/**
 * marketplaceMetrics - the first MEASURED SYNAPSE efficiency numbers (MK3.3, CC-20261206-ab28). Pure: no I/O.
 *
 * From each opportunity's stored time (pull) and the first time it reached each status (marketplace_opportunity_events):
 *   - median minutes pull -> scored, scored -> opened, opened -> draft_ready, draft_ready -> submitted
 *   - counts per current status; submitted = how many ever reached submitted
 *   - win rate = won / (won + lost); open opportunities never count (won = won, building or delivered now)
 *   - average won value from budget_max: INTERNAL ONLY (the tab for approvers); never in the briefing line
 *   - per build, hours from building to delivered
 * A number with no data is null and is shown as "not enough data yet", never 0 or NaN. A pair missing either time,
 * or running backwards (clock skew), is skipped. Same input, same output.
 * These numbers may be quoted only once measured here (spec section 10); aiValueService's constants are assumptions.
 */
export interface MetricsOpportunity { id: string; createdAt: Date; status: string; budgetMax: number | null }
export interface MetricsEvent { opportunityId: string; toStatus: string; at: Date }

export const STAGES = [
  { key: 'pull_scored', label: 'Pull to scored', from: 'pull', to: 'scored' },
  { key: 'scored_opened', label: 'Scored to opened', from: 'scored', to: 'opened' },
  { key: 'opened_draft', label: 'Opened to draft', from: 'opened', to: 'draft_ready' },
  { key: 'draft_submitted', label: 'Draft to submitted', from: 'draft_ready', to: 'submitted' },
] as const;

export interface MarketplaceMetrics {
  stages: Array<{ key: string; label: string; medianMinutes: number | null; n: number }>;
  counts: Record<string, number>;
  submitted: number;
  winRate: { value: number | null; won: number; lost: number };
  avgWonValue: number | null;
  builds: { medianHours: number | null; n: number; items: Array<{ id: string; hours: number }> };
}

export const NOT_ENOUGH = 'not enough data yet';
const WON = new Set(['won', 'building', 'delivered']);
const round1 = (x: number) => Math.round(x * 10) / 10;

/** The median, or null for no values. Even counts take the mean of the middle two. */
export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** The first time each opportunity reached each status. */
function firstTimes(events: MetricsEvent[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const e of events) {
    const t = e.at instanceof Date ? e.at.getTime() : NaN;
    if (!Number.isFinite(t)) continue;
    const m = out.get(e.opportunityId) ?? new Map<string, number>();
    if (!m.has(e.toStatus) || t < m.get(e.toStatus)!) m.set(e.toStatus, t);
    out.set(e.opportunityId, m);
  }
  return out;
}

const gap = (a: number | undefined, b: number | undefined, unitMs: number): number | null =>
  (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b) || b < a ? null : (b - a) / unitMs);

export function computeMetrics(opps: MetricsOpportunity[], events: MetricsEvent[]): MarketplaceMetrics {
  const first = firstTimes(events);
  const at = (o: MetricsOpportunity, s: string) => (s === 'pull' ? o.createdAt?.getTime() : first.get(o.id)?.get(s));
  const stages = STAGES.map((s) => {
    const mins = opps.map((o) => gap(at(o, s.from), at(o, s.to), 60000)).filter((x): x is number => x !== null);
    const m = median(mins);
    return { key: s.key, label: s.label, medianMinutes: m === null ? null : round1(m), n: mins.length };
  });
  const counts: Record<string, number> = {};
  for (const o of opps) counts[o.status] = (counts[o.status] ?? 0) + 1;
  const won = opps.filter((o) => WON.has(o.status));
  const lost = opps.filter((o) => o.status === 'lost').length;
  const values = won.map((o) => o.budgetMax).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  const items = opps.map((o) => ({ id: o.id, h: gap(at(o, 'building'), at(o, 'delivered'), 3600000) }))
    .filter((x): x is { id: string; h: number } => x.h !== null).map((x) => ({ id: x.id, hours: round1(x.h) }));
  const bh = median(items.map((x) => x.hours));
  return {
    stages, counts,
    submitted: opps.filter((o) => first.get(o.id)?.has('submitted')).length,
    winRate: { value: won.length + lost ? round1((100 * won.length) / (won.length + lost)) : null, won: won.length, lost },
    avgWonValue: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null,
    builds: { medianHours: bh === null ? null : round1(bh), n: items.length, items },
  };
}

/** Minutes as people read them: "42 min", "3.5 h", "2.1 days"; null as "not enough data yet". */
export function formatMinutes(m: number | null): string {
  if (m === null) return NOT_ENOUGH;
  if (m < 90) return `${round1(m)} min`;
  if (m < 48 * 60) return `${round1(m / 60)} h`;
  return `${round1(m / 1440)} days`;
}

/** The one weekly line for the Cory briefing. No money in it: the email leaves our systems. */
export function briefingLine(m: MarketplaceMetrics): string {
  const st = m.stages.map((s) => `${s.label.toLowerCase()} ${formatMinutes(s.medianMinutes)}`).join(', ');
  const win = m.winRate.value === null ? NOT_ENOUGH : `${m.winRate.value}% (${m.winRate.won} of ${m.winRate.won + m.winRate.lost})`;
  const builds = m.builds.medianHours === null ? NOT_ENOUGH : `${m.builds.medianHours} h median over ${m.builds.n}`;
  return `SYNAPSE marketplace, median times: ${st}. Submitted: ${m.submitted}. Win rate: ${win}. Builds: ${builds}.`;
}
