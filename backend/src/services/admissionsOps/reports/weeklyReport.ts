/**
 * The Weekly Opportunity Report as leadership receives it (AO8.2, kit demo/WeeklyReport.html): this week's counts
 * against last week's, what happened, decisions needed, the target, the sources and upcoming deadlines. When the
 * Payments reconciliation (AO6.3) finds a mismatch, a check-before-sending notice sits at the top, always.
 * Sending to leadership is a level-5 Approvals item, created ONCE per week (request id weekly-opportunity-<week>);
 * delivery is in-app (M0 Q12 A): approving records the decision and nothing is emailed.
 */
import AdmissionsOpsApproval from '../../../models/AdmissionsOpsApproval';
import { centralDay } from '../alerts/alertEngine';
import { handleIntent, type Caller } from '../intentService';
import { buildPayments } from '../payments/paymentsOverview';
import { planTarget } from '../targetMath';
import { currentTarget, type TargetRow } from '../today/targets';
import { listRequests } from '../compliance/complianceStore';
import { latestSnapshot } from '../tfc/tfcStore';
import { exceptionsOf } from '../tfc/tfcAudit';
import { BUILDERS, type Figure } from './reportBuilders';
import { periodOf, previous, type Period } from './reportPeriods';

export const SEND_ACTION = 'weeklyReport.sendToLeadership';
export const requestIdFor = (weekKey: string) => `weekly-opportunity-${weekKey}`;
const DAY = 86_400_000;

export interface WeeklyInput {
  week: Period; previousWeek: Period; now: Date; today: string;
  current: Figure[]; last: Figure[];
  mismatches: Array<{ label: string; detail: string }>;
  waitingLevel5: Array<{ summary: string }>;
  tfcStillInIpbc: number | null;
  target: TargetRow | null; paidInTarget: number | null;
  upcoming: Array<{ due_on: string; what: string }>;
  approval: { id: string; status: string; decided_by: string | null } | null;
}

const val = (fs: Figure[], key: string) => fs.find((f) => f.key === key)?.value ?? null;

/** PURE: the report from its inputs. */
export function assembleWeekly(i: WeeklyInput) {
  const keys: Array<[string, string]> = [['new_leads', 'New leads'], ['registrations', 'Registrations'], ['confirmed_paid', 'Confirmed paid'], ['activated', 'Activated'], ['revenue', 'Revenue on paid enrollments']];
  const counts = keys.map(([key, label]) => {
    const f = i.current.find((x) => x.key === key);
    return { key, label, value: f?.value ?? null, last_week: val(i.last, key), unit: f?.unit ?? 'count', source: f?.source ?? 'app.colaberry', pulled_at: f?.pulled_at ?? i.now.toISOString() };
  });
  const happened = counts.filter((c) => c.value !== null && c.last_week !== null && c.value !== c.last_week)
    .map((c) => `${c.label}: ${c.unit === 'usd' ? `$${(c.value as number).toLocaleString('en-US')}` : c.value}, ${(c.value as number) > (c.last_week as number) ? 'up' : 'down'} from ${c.unit === 'usd' ? `$${(c.last_week as number).toLocaleString('en-US')}` : c.last_week} last week.`);
  const decisions = [
    ...i.waitingLevel5.map((w) => ({ what: w.summary, where: 'Approvals' })),
    ...(i.tfcStillInIpbc ? [{ what: `Attendance for ${i.tfcStillInIpbc} student${i.tfcStillInIpbc === 1 ? '' : 's'} still in IPBC on a cancelled TFC contract`, where: 'TFC audit' }] : []),
  ];
  let target: { label: string; target: number; paid: number; remaining: number; days_left: number; daily_required: number; assumed_rate: number } | null = null;
  if (i.target && i.paidInTarget !== null) {
    const daysLeft = Math.max(0, Math.round((Date.parse(`${i.target.ends_on}T00:00:00Z`) - Date.parse(`${i.today}T00:00:00Z`)) / DAY) + 1);
    const plan = planTarget(i.target.target, i.paidInTarget, Math.max(1, daysLeft), i.target.assumed_rate);
    target = { label: i.target.label, target: i.target.target, paid: i.paidInTarget, remaining: plan.remaining, days_left: daysLeft, daily_required: plan.daily_required, assumed_rate: i.target.assumed_rate };
    if (plan.remaining > 0) decisions.push({ what: `Target pace: ${plan.daily_required} paid enrollments a day needed to reach ${i.target.target}`, where: 'Today' });
  }
  const sources = [...new Map(i.current.map((f) => [f.source, { source: f.source, pulled_at: f.pulled_at }])).values()];
  return {
    week: { key: i.week.key, label: i.week.label, start: i.week.start, end: i.week.end }, compared_with: i.previousWeek.label,
    notice: i.mismatches.length ? { text: 'Check before sending: the reconciliation found a mismatch that touches these figures.', mismatches: i.mismatches } : null,
    counts, happened, decisions, target, sources, upcoming: i.upcoming,
    approval: i.approval, delivery: 'In-app only (M0 Q12): approving records the decision; nothing is emailed.',
  };
}
export type WeeklyPayload = ReturnType<typeof assembleWeekly>;

/** The report as plain text: what the approver approves. */
export function renderText(w: WeeklyPayload): string {
  const money = (v: number | null, u: string) => (v === null ? 'not read' : u === 'usd' ? `$${v.toLocaleString('en-US')}` : String(v));
  return [
    `Weekly Opportunity Report, ${w.week.label} (${w.week.start} to ${w.week.end})`,
    ...(w.notice ? [w.notice.text, ...w.notice.mismatches.map((m) => `- ${m.label}: ${m.detail}`)] : []),
    '', ...w.counts.map((c) => `${c.label}: ${money(c.value, c.unit)} (last week ${money(c.last_week, c.unit)})`),
    '', 'What happened:', ...(w.happened.length ? w.happened.map((h) => `- ${h}`) : ['- No change from last week in these counts.']),
    '', 'Decisions needed:', ...(w.decisions.length ? w.decisions.map((d) => `- ${d.what} (${d.where})`) : ['- None.']),
    ...(w.target ? ['', `Against target: ${w.target.paid} of ${w.target.target} paid, ${w.target.remaining} remaining, ${w.target.days_left} days left.`] : []),
  ].join('\n');
}

async function approvalFor(weekKey: string) {
  const a = await AdmissionsOpsApproval.findOne({ where: { request_id: requestIdFor(weekKey) } });
  return a ? { id: a.id, status: a.status, decided_by: a.decided_by ?? null } : null;
}

export async function buildWeekly(now: Date = new Date()): Promise<WeeklyPayload> {
  const today = centralDay(now);
  const week = periodOf('weekly', today); const lastWeek = previous(week);
  const both = async (p: Period) => [...await BUILDERS.opportunity_pipeline!(p, now), ...await BUILDERS.enrollment_conversion!(p, now)];
  const [current, last, payments, approvals, snap, requests, target, approval] = await Promise.all([
    both(week), both(lastWeek), buildPayments(now), AdmissionsOpsApproval.findAll({ where: { status: 'open', level: 5 }, order: [['created_at', 'ASC']], limit: 20 }),
    latestSnapshot(), listRequests(), currentTarget(today), approvalFor(week.key),
  ]);
  let paidInTarget: number | null = null;
  if (target) paidInTarget = val(await BUILDERS.enrollment_conversion!({ cadence: 'weekly', key: 'target', start: target.starts_on, end: today < target.ends_on ? today : target.ends_on, label: 'target' }, now), 'confirmed_paid');
  return assembleWeekly({
    week, previousWeek: lastWeek, now, today, current, last,
    mismatches: payments.checks.filter((c) => c.result === 'mismatch').map((c) => ({ label: c.label, detail: c.detail })),
    waitingLevel5: approvals.filter((a) => a.request_id !== requestIdFor(week.key)).map((a) => ({ summary: a.summary })),
    tfcStillInIpbc: snap ? snap.accounts.filter((a) => exceptionsOf(a).includes('still_in_ipbc')).length : null,
    target, paidInTarget,
    upcoming: requests.filter((r) => r.due_on >= today && r.due_on <= new Date(Date.parse(`${today}T00:00:00Z`) + 14 * DAY).toISOString().slice(0, 10)).map((r) => ({ due_on: r.due_on, what: `${r.agency}: ${r.asked}` })),
    approval,
  });
}

/** Send to leadership = one level-5 Approvals item per week, carrying the report text as built. A second send for the
 *  same week, by anyone, returns the first item and creates nothing. */
export async function sendForApproval(caller: Caller, now: Date = new Date()): Promise<{ approval_id: string | null; created: boolean; outcome: string }> {
  const w = await buildWeekly(now);
  const prior = await AdmissionsOpsApproval.findOne({ where: { request_id: requestIdFor(w.week.key) } });
  if (prior) return { approval_id: prior.id, created: false, outcome: 'already_waiting' };
  const r = await handleIntent({ request_id: requestIdFor(w.week.key), type: 'invoke', screen: 'weeklyReport', action: SEND_ACTION,
    params: { title: `Weekly Opportunity Report, ${w.week.label}`, body: renderText(w), period_key: w.week.key, ...(w.notice ? { reason: w.notice.text } : {}) } }, caller);
  if (r.outcome !== 'sent_to_approval') {
    // Two people sending at the same instant: the loser's request id was just taken by the winner. Answer as waiting.
    const won = await AdmissionsOpsApproval.findOne({ where: { request_id: requestIdFor(w.week.key) } });
    if (won) return { approval_id: won.id, created: false, outcome: 'already_waiting' };
  }
  return { approval_id: r.approval_id, created: r.outcome === 'sent_to_approval' && !r.replayed, outcome: r.outcome };
}
