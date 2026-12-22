/**
 * Every blueprint trigger (AO5.1), registered once. The live ones read this platform's database through
 * triggerQueries.ts and turn rows into alerts with the PURE rules below (tested without a database). The rest are
 * registered so Today can say exactly what each one is waiting for:
 *   needs a system that is not connected: the engine's gate reports "needs <System>";
 *   needs data nothing reads yet: `unavailable` says what, and the engine reports it the same way.
 *
 * Thresholds (logged assumptions, one place to change them):
 *   paid but not activated   paid 1 to 90 days ago, access due, portal off or no cohort
 *   registered but unpaid    registered in the last 30 days, not paid, no paying subscription: ONE group alert
 *   inactivity               7 to 29 days without completing a lesson card (7 is the Reese signal's threshold; only a
 *                            completed card counts, per Taiwo 2026-12-22, so page visits and opened cards do not): one alert
 *                            each; 30+ days: ONE group alert with the count (they would otherwise repeat daily for
 *                            months; 25 of 56 in production on 2026-11-29)
 *   upcoming renewal         annual: within 14 days; monthly: within 7 days and only without autopay
 */
import type { AlertCandidate, TriggerDef } from './triggerTypes';
import { DEFAULT_THRESHOLDS, type Thresholds } from './thresholds';
import {
  readActivity, readPaidNotActivated, readPaymentFailures, readRegisteredUnpaid, readRenewals,
  type ActivityRow, type PaidNotActivatedRow, type PaymentFailureRow, type RenewalRow, type UnpaidCountRow,
} from './triggerQueries';
import { centralDay } from './alertEngine';

const DAY = 86_400_000;
export const INACTIVE_DAYS = 7;
export const LONG_IDLE_DAYS = 30;
const name = (n: string | null | undefined) => (n && n.trim()) || 'Unnamed student';
const ms = (v: Date | string | null | undefined) => (v ? new Date(v).getTime() : NaN);
const dateText = (v: Date | string) => centralDay(new Date(v));

export function paidNotActivated(rows: PaidNotActivatedRow[]): AlertCandidate[] {
  return rows.map((r) => {
    const missing = [r.portal_enabled !== true ? 'portal access is off' : null, !r.has_cohort ? 'no cohort is assigned' : null].filter(Boolean).join(' and ');
    return { subject_kind: 'student', subject_ref: r.id, subject_label: name(r.full_name), reason: `Paid, but ${missing}.` };
  });
}

export function registeredUnpaid(row: UnpaidCountRow, windowDays: number): AlertCandidate[] {
  if (!row.n) return [];
  const oldest = row.oldest ? ` The oldest registered on ${dateText(row.oldest)}.` : '';
  return [{ subject_kind: 'group', subject_ref: 'group:registered_unpaid', subject_label: `${row.n} registrant${row.n === 1 ? '' : 's'} not paid`,
    reason: `${row.n} people registered in the last ${windowDays} days and have not paid.${oldest}` }];
}

/** One alert per student; a past-due subscription is the clearer fact, so it wins over a failed enrollment payment. */
export function paymentFailures(rows: PaymentFailureRow[]): AlertCandidate[] {
  const best = new Map<string, PaymentFailureRow>();
  for (const r of rows) if (!best.has(r.id) || r.source === 'subscription') best.set(r.id, r);
  return [...best.values()].map((r) => ({ subject_kind: 'student', subject_ref: r.id, subject_label: name(r.full_name),
    reason: r.source === 'subscription' ? `Recurring ${r.plan ?? ''} payment is past due in PaySimple.`.replace('  ', ' ') : 'The enrollment payment failed.' }));
}

export function inactive(rows: ActivityRow[], now: Date, t: Thresholds = DEFAULT_THRESHOLDS): AlertCandidate[] {
  const limit = now.getTime() - t.inactive_days * DAY;
  const out: AlertCandidate[] = [];
  let longIdle = 0;
  for (const r of rows) {
    const last = ms(r.last_card);
    const seen = Number.isFinite(last) ? last : ms(r.since);
    if (Number.isNaN(seen) || seen >= limit) continue;
    const days = Math.floor((now.getTime() - seen) / DAY);
    if (days >= t.long_idle_days) { longIdle += 1; continue; }
    out.push({ subject_kind: 'student', subject_ref: r.id, subject_label: name(r.full_name),
      reason: Number.isFinite(last) ? `No lesson card completed in ${days} days (last on ${dateText(new Date(last))}).` : `No lesson card completed since enrolling ${days} days ago.` });
  }
  if (longIdle) {
    out.push({ subject_kind: 'group', subject_ref: 'group:idle_30_days', subject_label: `${longIdle} paid student${longIdle === 1 ? '' : 's'} idle ${t.long_idle_days}+ days`,
      reason: `${longIdle} paid, active students have not completed a lesson card for ${t.long_idle_days} days or more.` });
  }
  return out;
}

export function renewals(rows: RenewalRow[], now: Date, t: Thresholds = DEFAULT_THRESHOLDS): AlertCandidate[] {
  return rows.filter((r) => r.plan === 'annual' ? ms(r.current_period_end) <= now.getTime() + t.renewal_annual_days * DAY : !r.autopay && ms(r.current_period_end) <= now.getTime() + t.renewal_monthly_days * DAY)
    .map((r) => ({ subject_kind: 'student', subject_ref: r.id, subject_label: name(r.full_name),
      reason: `${r.plan === 'annual' ? 'Annual' : 'Monthly'} membership renews on ${dateText(r.current_period_end)}${r.autopay ? ' (autopay on)' : ' with no autopay: someone has to collect it'}.` }));
}

const never = async (): Promise<AlertCandidate[]> => { throw new Error('ContractViolation: a trigger waiting on a system was evaluated'); };

export const TRIGGERS: TriggerDef[] = [
  { id: 'paid_not_activated', label: 'Paid but not activated', section: 'admissions', needs: ['app_colaberry'],
    evaluate: async (now, t) => paidNotActivated(await readPaidNotActivated(centralDay(now), new Date(now.getTime() - t.paid_window_days * DAY), new Date(now.getTime() - DAY))) },
  { id: 'registered_unpaid', label: 'Registered but unpaid', section: 'admissions', needs: ['app_colaberry'],
    evaluate: async (now, t) => registeredUnpaid(await readRegisteredUnpaid(new Date(now.getTime() - t.registered_window_days * DAY)), t.registered_window_days) },
  { id: 'payment_failure', label: 'Recurring payment failure', section: 'payments', needs: ['app_colaberry', 'paysimple'],
    evaluate: async () => paymentFailures(await readPaymentFailures()) },
  { id: 'inactivity', label: 'Student inactivity', section: 'students', needs: ['app_colaberry'],
    evaluate: async (now, t) => inactive(await readActivity(new Date(now.getTime() - t.inactive_days * DAY)), now, t) },
  { id: 'upcoming_renewal', label: 'Upcoming renewal', section: 'payments', needs: ['app_colaberry'],
    evaluate: async (now, t) => renewals(await readRenewals(now, new Date(now.getTime() + Math.max(t.renewal_annual_days, t.renewal_monthly_days) * DAY)), now, t) },
  { id: 'crm_revenue_mismatch', label: 'CRM revenue mismatch', section: 'payments', needs: ['ghl', 'paysimple'],
    unavailable: 'needs GHL opportunity data (pipelines), which nothing reads yet', evaluate: never },
  { id: 'target_behind', label: 'Target behind schedule', section: 'admissions', needs: ['app_colaberry'],
    unavailable: 'needs an enrollment target, which the targets table (AO5.2) will hold', evaluate: never },
  { id: 'cancelled_contract_active', label: 'Cancelled contract, active student', section: 'payments', needs: ['tfc', 'app_colaberry'], evaluate: never },
  { id: 'formal_dispute', label: 'Formal dispute', section: 'payments', needs: ['tfc'], evaluate: never },
  { id: 'overdue_ticket', label: 'Overdue support ticket', section: 'students', needs: ['zendesk'], evaluate: never },
  { id: 'unanswered_email', label: 'Unanswered email', section: 'communications', needs: ['gmail'], evaluate: never },
  { id: 'workforce_deadline', label: 'Workforce deadline', section: 'compliance', needs: ['sheets'], evaluate: never },
];
