/**
 * The Payments screen (AO6.3, kit demo/Payments.html). Each reconciliation is a PURE comparison of two sides, each side
 * naming its system, its value and whether it could be read. A check never invents a side: a side not read makes the
 * result "needs <system>", a side down makes it "could not check". No write to any payment system, ever; refunds,
 * recalls and extensions are level 5 and only ever become Approvals items (intentPolicy). No endpoint returns card or
 * bank details: nothing here selects or carries them.
 *
 *   ghl_won_vs_paysimple      needs GHL opportunity data (nothing reads it)
 *   tfc_vs_academic           needs TFC
 *   paid_vs_activated         payment_status paid (PaySimple's outcome on the enrollment) vs portal access (app.colaberry)
 *   workforce_vs_payments     needs Google Sheets (the workforce invoices)
 *   schedules_vs_memberships  live PaySimple recurring schedules (GET only, billingGatewayState) vs memberships in our book
 */
import AdmissionsOpsApproval from '../../../models/AdmissionsOpsApproval';
import { getPaySimpleGatewayState } from '../../billing/billingGatewayState';
import { ACTIONS } from '../agentManifest';
import { readBookSchedules, readFailures, readPaidVsActivated, readPlanMix, type BookScheduleRow, type FailureRow, type PaidActivatedRow, type PlanRow } from './paymentsQueries';

const DAY = 86_400_000;
type SideState = 'ok' | 'down' | 'not_read';
export interface Side { system: string; label: string; value: number | null; state: SideState; note: string | null }
export interface Check { id: string; label: string; left: Side; right: Side; result: 'matches' | 'mismatch' | 'needs' | 'could_not_check'; detail: string; exceptions: Array<{ label: string; ref: string | null }> }

const notRead = (system: string, label: string, note: string): Side => ({ system, label, value: null, state: 'not_read', note });

/** Compare two read sides. Equal values match; otherwise the exceptions name each record on one side only. */
export function compare(id: string, label: string, left: Side, right: Side, exceptions: Check['exceptions'] = [], exceptionCount?: number): Check {
  if (left.state === 'not_read' || right.state === 'not_read') {
    // The detail names what is needed (a side whose note says so); the other side was simply not compared.
    const needs = [left, right].filter((s) => s.state === 'not_read' && s.note?.startsWith('needs'));
    return { id, label, left, right, result: 'needs', detail: (needs.length ? needs : [left, right].filter((s) => s.state === 'not_read')).map((s) => s.note ?? `needs ${s.system}`).join('; '), exceptions: [] };
  }
  if (left.state === 'down' || right.state === 'down') {
    const down = [left, right].filter((s) => s.state === 'down').map((s) => s.system).join(' and ');
    return { id, label, left, right, result: 'could_not_check', detail: `${down} did not answer, so this was not compared`, exceptions: [] };
  }
  const same = left.value === right.value && exceptions.length === 0;
  const n = exceptionCount ?? (exceptions.length || Math.abs((left.value ?? 0) - (right.value ?? 0)));
  const shown = exceptions.length > 0 && exceptions.length < n ? ` (the first ${exceptions.length} listed)` : '';
  return { id, label, left, right, result: same ? 'matches' : 'mismatch', detail: same ? 'Both systems agree' : `${n} exception${n === 1 ? '' : 's'}${shown}`, exceptions };
}

export function paidVsActivated(r: PaidActivatedRow): Check {
  return compare('paid_vs_activated', 'Paid against activated (last 90 days)',
    { system: 'paysimple', label: 'Charged by PaySimple', value: r.paid, state: 'ok',
      note: `${r.marked_paid} marked paid in our book; ${r.marked_paid - r.paid} of them without a live PaySimple charge (comp, TFC, sponsor, hand-marked or test), so not compared here` },
    { system: 'app_colaberry', label: 'Portal access on', value: r.activated, state: 'ok', note: null },
    r.not_activated.map((n) => ({ label: `${n.full_name?.trim() || 'Unnamed'}: paid, no access`, ref: n.id })), r.not_activated_count);
}

/** gatewayIds undefined = PaySimple did not answer. */
export function schedulesVsMemberships(gatewayIds: string[] | undefined, book: BookScheduleRow[]): Check {
  const inBook = new Set(book.map((b) => b.schedule_id));
  const gw = gatewayIds ? new Set(gatewayIds) : null;
  const exceptions = gw ? [
    ...[...gw].filter((id) => !inBook.has(id)).sort().map((id) => ({ label: `PaySimple schedule ${id} has no membership in our book`, ref: null })),
    ...book.filter((b) => !gw.has(b.schedule_id)).map((b) => ({ label: `${b.full_name?.trim() || 'Unnamed'} (${b.plan}): no live PaySimple schedule`, ref: b.enrollment_id })),
  ] : [];
  return compare('schedules_vs_memberships', 'PaySimple recurring schedules against memberships',
    gw ? { system: 'paysimple', label: 'Live recurring schedules (Accelerator prices)', value: gw.size, state: 'ok', note: null }
      : { system: 'paysimple', label: 'Live recurring schedules', value: null, state: 'down', note: 'PaySimple did not answer' },
    { system: 'app_colaberry', label: 'Memberships on a schedule in our book', value: book.length, state: 'ok', note: null }, exceptions);
}

/** One suggested step per failed payment, from what PaySimple said happened. Money moves only through a person. */
export function stepFor(reason: string | null): string {
  const r = (reason ?? '').toLowerCase();
  if (/revers|return|chargeback|dispute/.test(r)) return 'Call; possible dispute: escalate';
  if (/expir/.test(r)) return 'Send an update-card link';
  return 'Payment-assistance message, offer a new date';
}

export interface PaymentsInput { now: Date; paidActivated: PaidActivatedRow; gatewayIds: string[] | undefined; book: BookScheduleRow[]; failures: FailureRow[]; plans: PlanRow[]; waiting: Array<{ id: string; action: string; summary: string; level: number; created_at: Date | string }> }

const PLAN_LABEL: Record<string, string> = { monthly: 'AI monthly', annual: 'AI annual', other_paid: 'Paid enrollment, no membership (legacy, TFC or direct)' };

export function assemblePayments(i: PaymentsInput) {
  const pulled = i.now.toISOString();
  const total = i.plans.reduce((a, p) => a + p.n, 0);
  return {
    generated_at: pulled,
    checks: [
      compare('ghl_won_vs_paysimple', 'GHL Won against PaySimple', notRead('ghl', 'Won opportunities', 'needs GHL opportunity data, which nothing reads yet'), { system: 'paysimple', label: 'Payments', value: null, state: 'not_read', note: 'not compared' }),
      compare('tfc_vs_academic', 'TFC contracts against academic status', notRead('tfc', 'TFC contract status', 'needs TFC'), { system: 'app_colaberry', label: 'Academic status', value: null, state: 'not_read', note: 'not compared' }),
      paidVsActivated(i.paidActivated),
      compare('workforce_vs_payments', 'Workforce invoices against payments', notRead('sheets', 'Workforce invoices', 'needs Google Sheets'), { system: 'paysimple', label: 'Payments', value: null, state: 'not_read', note: 'not compared' }),
      schedulesVsMemberships(i.gatewayIds, i.book),
    ].map((c) => ({ ...c, pulled_at: pulled })),
    failures: i.failures.map((f) => ({ enrollment_id: f.enrollment_id, name: f.full_name?.trim() || 'Unnamed', plan: f.plan, what_happened: f.reason?.trim() || 'Past due (no reason recorded)',
      last_attempt: new Date(f.last_attempt).toISOString(), step: stepFor(f.reason), link: `/admin/admissions-ops/students/${f.enrollment_id}` })),
    plan_mix: { total, source: 'app_colaberry', pulled_at: pulled, plans: ['monthly', 'annual', 'other_paid'].map((p) => { const n = i.plans.find((x) => x.plan === p)?.n ?? 0; return { plan: p, label: PLAN_LABEL[p], n, share: total ? Math.round((n / total) * 1000) / 10 : 0 }; }) },
    waiting_on_approval: i.waiting.map((w) => ({ id: w.id, kind: ACTIONS.get(w.action)?.label ?? w.action, summary: w.summary, level: w.level, created_at: new Date(w.created_at).toISOString() })),
    rule: 'Refunds, recalls, adjustments, suspensions and forgiveness always wait for a person. Nothing here writes to a payment system.',
  };
}
export type PaymentsPayload = ReturnType<typeof assemblePayments>;

export async function buildPayments(now: Date = new Date()) {
  const [paidActivated, gateway, book, failures, plans, waiting] = await Promise.all([
    readPaidVsActivated(new Date(now.getTime() - 90 * DAY)), getPaySimpleGatewayState(), readBookSchedules(), readFailures(), readPlanMix(),
    AdmissionsOpsApproval.findAll({ where: { status: 'open', screen: ['payments', 'tfcAudit'] }, order: [['created_at', 'ASC']], limit: 50 }),
  ]);
  return assemblePayments({ now, paidActivated, gatewayIds: gateway.scheduleIds, book, failures, plans,
    waiting: waiting.map((w) => ({ id: w.id, action: w.action, summary: w.summary, level: w.level, created_at: w.created_at })) });
}
