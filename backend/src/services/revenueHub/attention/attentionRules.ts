/**
 * RV2.3: the nine Needs-attention rules as pure functions. No I/O and no clock reads: `now` and the
 * thresholds come in, so the same day and input always give the same item (spec: idempotent).
 *
 * Each rule returns ONE item summarising every subject it matched (the design's queue shows one row
 * per rule), or null when nothing matches. Money at stake is integer cents, or null when the data
 * has no natural amount; it is never estimated to fill the column.
 */
import { addWorkdays, centralDay } from '../../../utils/workdays';
import { isFailedStatus } from '../../paysimpleScheduleHealth';
import { RULES, type Lens, type RuleKey, type Thresholds, type When } from './attentionConfig';

export interface AttentionItem {
  rule: RuleKey | 'couldNotCheck';
  lens: Lens | null;
  when: When;
  title: string;
  why: string;
  sources: string[];
  href: string;
  moneyAtStake: number | null;
}

export interface ProposalInput { id: string; label: string; optionsSentAt: Date; proposalSentAt: Date | null; signedAt: Date | null; lostAt: Date | null; dealCents: number | null }
export interface ChargeInput { id: string; label: string; amountCents: number; status: string | null; collected: boolean; paymentDate: Date }
export interface RefundInput { id: string; label: string; amountCents: number; status: string; createdAt: Date }
export interface StallInput { id: string; label: string; stallRisk: string; projectedCents: number | null }
export interface LeadInput { id: string; label: string; temperature: string | null; lastContactAt: Date | null; createdAt: Date }
export interface ReviewInput { id: string; label: string; score: number; expectedCents: number | null }
export interface PageInput { path: string; visitors: number; booked: number }
export interface RenewalInput { id: string; label: string; amountCents: number | null; dueDate: string; inDays: number }
export interface CardInput { key: string; label: string; verdict?: string; status: string; drillDownKey: string }

const HOUR = 3600_000;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const usd = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
/** A day as 'Jan 31' in Central. A bare YYYY-MM-DD is that calendar day (read at noon UTC, so no zone can move it). */
export const shortDay = (d: Date | string) => new Date(typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T12:00:00Z` : d)
  .toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' });
/** "A, B and 3 more": at most three names, in the order given. */
export function names(labels: readonly string[], max = 3): string {
  const shown = labels.slice(0, max);
  const more = labels.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0] ?? '';
}
function sumOrNull(values: ReadonlyArray<number | null>): number | null {
  const known = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}
function item(rule: RuleKey, title: string, why: string, moneyAtStake: number | null, href = RULES[rule].href): AttentionItem {
  const m = RULES[rule];
  return { rule, lens: m.lens, when: m.when, title, why, sources: [...m.sources], href, moneyAtStake };
}

/** Options sent, no proposal, and today is past the Nth working day after sending (Central). */
export function proposalOwed(rows: readonly ProposalInput[], now: Date, t: Thresholds): AttentionItem | null {
  const today = centralDay(now);
  const hit = rows
    .filter((r) => !r.proposalSentAt && !r.signedAt && !r.lostAt && today > addWorkdays(centralDay(r.optionsSentAt), t.proposalOwedWorkdays))
    .sort((a, b) => a.optionsSentAt.getTime() - b.optionsSentAt.getTime() || a.id.localeCompare(b.id));
  if (!hit.length) return null;
  const first = hit[0];
  const title = hit.length === 1 ? `${first.label} is waiting on a proposal` : `${hit.length} clients are waiting on a proposal`;
  const why = `Options sent ${shortDay(first.optionsSentAt)}${hit.length > 1 ? ` to ${first.label}, the longest wait` : ''}; no proposal sent after ${t.proposalOwedWorkdays} working days.`;
  return item('proposalOwed', title, why, sumOrNull(hit.map((r) => r.dealCents)), hit.length === 1 ? `/admin/enterprise-clients/${first.id}` : undefined);
}

/** A PaySimple charge not collected, with a failed status, dated within the last N days. */
export function paymentFailed(rows: readonly ChargeInput[], now: Date, t: Thresholds): AttentionItem | null {
  const since = now.getTime() - t.paymentFailedDays * 24 * HOUR;
  const hit = rows
    .filter((r) => !r.collected && isFailedStatus(r.status) && r.paymentDate.getTime() >= since)
    .sort((a, b) => b.paymentDate.getTime() - a.paymentDate.getTime() || a.id.localeCompare(b.id));
  if (!hit.length) return null;
  const who = [...new Set(hit.map((r) => r.label))];
  return item('paymentFailed', `${plural(hit.length, 'payment')} failed in the last ${t.paymentFailedDays} days`,
    `${names(who)}. Newest failure ${shortDay(hit[0].paymentDate)}.`, sumOrNull(hit.map((r) => r.amountCents)));
}

/** A refund row still pending N minutes after it was started: the PaySimple call never finished. */
export function refundStuck(rows: readonly RefundInput[], now: Date, t: Thresholds): AttentionItem | null {
  const before = now.getTime() - t.refundStuckMinutes * 60_000;
  const hit = rows.filter((r) => r.status === 'pending' && r.createdAt.getTime() <= before)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  if (!hit.length) return null;
  return item('refundStuck', `${plural(hit.length, 'refund')} stuck in progress`,
    `${names(hit.map((r) => r.label))}: started over ${t.refundStuckMinutes} minutes ago and never finished. Check PaySimple before trying again.`,
    sumOrNull(hit.map((r) => r.amountCents)));
}

/** Opportunities whose stall risk is one of the configured levels. */
export function stallingDeals(rows: readonly StallInput[], _now: Date, t: Thresholds): AttentionItem | null {
  const hit = rows.filter((r) => t.stallRiskLevels.includes(r.stallRisk))
    .sort((a, b) => (b.projectedCents ?? -1) - (a.projectedCents ?? -1) || a.id.localeCompare(b.id));
  if (!hit.length) return null;
  return item('stallingDeals', `${plural(hit.length, 'deal')} at high stall risk`,
    `Most at stake: ${names(hit.map((r) => r.label))}. Each has a suggested next step on the at-risk list.`,
    sumOrNull(hit.map((r) => r.projectedCents)));
}

/** A lead at a hot temperature whose last contact (or, never contacted, creation) is N hours old or more. */
export function highIntentUntouched(rows: readonly LeadInput[], now: Date, t: Thresholds): AttentionItem | null {
  const before = now.getTime() - t.untouchedHours * HOUR;
  const hit = rows
    .filter((r) => r.temperature !== null && t.hotTemperatures.includes(r.temperature) && (r.lastContactAt ?? r.createdAt).getTime() <= before)
    .sort((a, b) => (a.lastContactAt ?? a.createdAt).getTime() - (b.lastContactAt ?? b.createdAt).getTime() || a.id.localeCompare(b.id));
  if (!hit.length) return null;
  return item('highIntentUntouched', `${plural(hit.length, 'hot lead')} with no contact in ${t.untouchedHours} hours`,
    `Longest waiting: ${names(hit.map((r) => r.label))}.`, null, hit.length === 1 ? `/admin/leads/${hit[0].id}` : undefined);
}

/** Pending Lead Queue prospects scoring at or above the minimum. */
export function waitingForReview(rows: readonly ReviewInput[], _now: Date, t: Thresholds): AttentionItem | null {
  const hit = rows.filter((r) => r.score >= t.reviewMinScore).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  if (!hit.length) return null;
  return item('waitingForReview', `${plural(hit.length, 'prospect')} in the Lead Queue score ${t.reviewMinScore}+`,
    `Highest: ${names(hit.map((r) => `${r.label} (${r.score})`))}. Approve or reject them in the queue.`, sumOrNull(hit.map((r) => r.expectedCents)));
}

/** A page in the top share of traffic whose booking rate is under the maximum. Input is ranked by visitors. */
export function leakyPage(rows: readonly PageInput[], _now: Date, t: Thresholds): AttentionItem | null {
  const ranked = [...rows].sort((a, b) => b.visitors - a.visitors || a.path.localeCompare(b.path));
  const top = ranked.slice(0, Math.ceil(ranked.length * t.leakyTopFraction));
  const hit = top.filter((r) => r.visitors > 0 && r.booked / r.visitors < t.leakyMaxBookRate);
  if (!hit.length) return null;
  const w = hit[0];
  const rate = ((w.booked / w.visitors) * 100).toFixed(1);
  const title = `${w.path}: ${w.visitors.toLocaleString('en-US')} visitors, ${rate}% book${hit.length > 1 ? ` (and ${hit.length - 1} more)` : ''}`;
  return item('leakyPage', title, `A top-third traffic page booking under ${t.leakyMaxBookRate * 100}% in the last ${t.leakyFunnelDays} days.`, null);
}

/** Active renewals due from today through N days ahead. */
export function renewalsDue(rows: readonly RenewalInput[], _now: Date, t: Thresholds): AttentionItem | null {
  const hit = rows.filter((r) => r.inDays >= 0 && r.inDays <= t.renewalsWithinDays)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  if (!hit.length) return null;
  const total = sumOrNull(hit.map((r) => r.amountCents));
  const known = hit.every((r) => r.amountCents !== null);
  const span = hit.length === 1 ? `on ${shortDay(hit[0].dueDate)}` : `between ${shortDay(hit[0].dueDate)} and ${shortDay(hit[hit.length - 1].dueDate)}`;
  return item('renewalsDue', `${plural(hit.length, 'renewal')} in the next ${t.renewalsWithinDays} days`, total === null ? `Amount unknown, due ${span}.` : `${usd(total)}${known ? '' : ' known so far'} due ${span}.`, total);
}

/** Revenue Room figures the board itself says cannot be measured yet. */
export function cannotBeMeasured(rows: readonly CardInput[]): AttentionItem | null {
  const hit = rows.filter((r) => r.verdict === 'uncountable' || r.status === 'unmeasurable');
  if (!hit.length) return null;
  return item('cannotBeMeasured', `${plural(hit.length, 'Revenue Room figure')} cannot be measured yet`,
    `${names(hit.map((r) => r.label))}. Each needs a number recorded before it counts.`, null,
    hit.length === 1 ? `/admin/revenue-room/${hit[0].drillDownKey}` : undefined);
}
