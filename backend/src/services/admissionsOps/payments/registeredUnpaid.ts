/**
 * Registered but not paid? (Task 3, intern request 216b253f, step 2.) Pure: given what app.colaberry and PaySimple say
 * about ONE person, return one of the four answers admissions agreed in step 1, with the reasons, and list every place
 * the platform's own payment field disagrees with PaySimple.
 *
 * The rules are the ones an intern and the admissions lead checked by hand on 21 Dec 2026 (10 people, all 10 agreed):
 *   Registered = an app.colaberry account (an enrollment). An Open House signup alone does not count.
 *   Paid       = a real payment on record in PaySimple, or a paid plan that is active or past due.
 *   PaySimple is the record for money. All payments go through it, so the enrollment's own payment_status is NEVER
 *   used to decide the answer: in step 1 it said "paid" for 4 of 10 people PaySimple had no payment for, or who were past
 *   due. It is only compared, and each disagreement is reported as a mismatch.
 *   A no-charge account is any of: an Explorer enrollment, a guest-tier enrollment (older portal accounts are still
 *   enrollment_type standard with tier guest until the T207 backfill runs; conversionState.ts never counts guest as paid),
 *   or a granted comp seat (subscriptions.plan = comp). It answers "Yes, free account" even when PaySimple shows a payment (the admissions lead's call on Person 6);
 *   that payment is reported as a mismatch for a person to look at.
 *   An active paid plan beats a $0 label (Ali, 29 Dec 2026, after the 10-person test): a no-charge account that also has an active or
 *   past-due monthly/annual subscription in app.colaberry, or an active PaySimple payment plan, is being charged, so it is judged as a
 *   paid track. A one-off PaySimple payment alone does not override the label (that is still the Person 6 call above).
 *   Several accounts on one email: withdrawn accounts are set aside, and if exactly one account is left it is the one judged (Ali,
 *   29 Dec 2026). Two or more live accounts, or none, is still "Can't tell".
 *
 * Failure modes handled: no account, more than one account on the email, PaySimple unreadable, no PaySimple customer,
 * only part of the payment history readable. Every one of those that leaves the answer unknown is "Can't tell", never a
 * guess. Not handled here: matching a person by name (a name is never a key), and payments taken outside PaySimple.
 */
import type { ScheduleStateReading } from '../../paysimpleScheduleState';

export type Answer = 'free_account' | 'payment_pending' | 'no' | 'cant_tell';

export const ANSWER_LABEL: Record<Answer, string> = {
  free_account: 'Yes, $0 account',
  payment_pending: 'Yes, enrolled and payment pending',
  no: 'No',
  cant_tell: "Can't tell",
};

/** One app.colaberry enrollment, as read. No name, email or amount is carried. */
export interface EnrollmentRecord {
  status: string | null;
  enrollment_type: string | null;
  tier: string | null;
  /** A granted $0 seat: an active or past-due subscription on plan comp. */
  comp_seat: boolean;
  /** A paid plan in app.colaberry: an active or past-due subscription on plan monthly or annual. */
  paid_plan: boolean;
  /** The platform's own field ('paid' | 'pending' | 'pending_invoice' | 'failed'). Compared, never trusted. */
  payment_status: string | null;
  registered_at: string | null;
}

/** One PaySimple payment: its status and date only. */
export interface PaymentRecord { status: string; date: string | null }

export type PaySimpleView =
  | {
    kind: 'read';
    payments: PaymentRecord[];
    /** False when only the newest part of the account's payments could be searched, so an older payment may exist. */
    paymentsComplete: boolean;
    schedules: ScheduleStateReading[];
    /** How the read went, when it matters (a fallback, more than one customer). Shown as reasons. */
    notes: string[];
  }
  | { kind: 'no_customer' }
  | { kind: 'unavailable'; error_class: string };

export interface Verdict {
  answer: Answer;
  label: string;
  registered_on: string | null;
  reasons: string[];
  mismatches: string[];
}

/** A payment that really happened. Failed, returned, voided and refunded payments do not count. */
const REAL = new Set(['settled', 'posted', 'authorized']);
const FAILED = /fail|return|declin|nsf|chargeback/i;

export const isRealPayment = (p: PaymentRecord): boolean => REAL.has(p.status.trim().toLowerCase());

const dateOnly = (iso: string | null): string | null => (iso ? new Date(iso).toISOString().slice(0, 10) : null);

/** Newest first; undated payments last, so they never pose as the latest. */
function newestFirst(payments: PaymentRecord[]): PaymentRecord[] {
  const t = (p: PaymentRecord) => (p.date ? new Date(p.date).getTime() : -Infinity);
  return [...payments].sort((a, b) => t(b) - t(a));
}

function verdict(answer: Answer, registered_on: string | null, reasons: string[], mismatches: string[]): Verdict {
  return { answer, label: ANSWER_LABEL[answer], registered_on, reasons, mismatches };
}

/** Why this account has no charge, in the order the platform itself would say it. */
function noChargeReason(e: EnrollmentRecord): string {
  if (e.enrollment_type === 'explorer') return 'Explorer account in app.colaberry, which has no charge.';
  if (e.comp_seat) return 'Granted a $0 seat (a comp subscription), so there is nothing to pay.';
  return 'Guest-tier account in app.colaberry, which the platform never counts as paid.';
}

export const isNoChargeAccount = (e: EnrollmentRecord): boolean =>
  e.enrollment_type === 'explorer' || e.tier === 'guest' || e.comp_seat;

/** Being charged right now: a paid plan in app.colaberry, or a PaySimple plan that will draw again. */
export const hasActivePaidPlan = (e: EnrollmentRecord, ps: PaySimpleView): boolean =>
  e.paid_plan || (ps.kind === 'read' && ps.schedules.some((s) => s.state === 'active'));

/** Why a $0-labeled account is still judged as paid. */
function labelOverridden(e: EnrollmentRecord): string {
  const label = e.enrollment_type === 'explorer' ? 'Marked as an Explorer account'
    : e.comp_seat ? 'Has a granted $0 seat' : 'Marked as a guest-tier account';
  const where = e.paid_plan ? 'an active paid plan in app.colaberry' : 'an active PaySimple payment plan';
  return `${label}, but it also has ${where}, so it is judged as a paid account.`;
}

function freeAccount(e: EnrollmentRecord, ps: PaySimpleView, on: string | null): Verdict {
  const reasons = [noChargeReason(e)];
  const mismatches: string[] = [];
  if (e.status === 'withdrawn') reasons.push('The account is marked withdrawn, and app.colaberry records no withdrawal date.');
  if (e.payment_status === 'pending' || e.payment_status === 'pending_invoice') {
    mismatches.push('app.colaberry shows payment pending, but this account has no charge.');
  }
  if (ps.kind === 'read' && ps.payments.some(isRealPayment)) {
    mismatches.push('PaySimple has a payment for this no-charge account. Check whether they should be on a paid plan.');
  }
  return verdict('free_account', on, reasons, mismatches);
}

function paidTrack(e: EnrollmentRecord, ps: PaySimpleView, on: string | null, lead: string[] = []): Verdict {
  const showsPaid = e.payment_status === 'paid';
  const reasons = [...lead, isNoChargeAccount(e) ? labelOverridden(e) : 'Enrolled on a paid track in app.colaberry.'];
  if (e.status === 'withdrawn') reasons.push('The account is marked withdrawn, and app.colaberry records no withdrawal date.');

  if (ps.kind === 'unavailable') {
    return verdict('cant_tell', on, [...reasons, `PaySimple could not be read (${ps.error_class}), so payment is unknown.`], []);
  }
  if (ps.kind === 'no_customer') {
    return verdict('payment_pending', on,
      [...reasons, 'No PaySimple customer for this email or the id stored on the enrollment. All payments go through PaySimple, so there is no payment.'],
      showsPaid ? ['app.colaberry shows paid, but PaySimple has no record of this person.'] : []);
  }

  reasons.push(...ps.notes);
  const real = newestFirst(ps.payments.filter(isRealPayment));
  const latest = newestFirst(ps.payments)[0];
  if (real.length) {
    const r = [...reasons, `PaySimple has ${real.length} payment${real.length === 1 ? '' : 's'} on record (latest ${dateOnly(real[0].date) ?? 'undated'}).`];
    const m: string[] = [];
    if (latest && FAILED.test(latest.status)) {
      r.push('The latest PaySimple payment failed, so the plan is past due. Past due still counts as paid.');
      if (showsPaid) m.push('app.colaberry shows paid, but the latest PaySimple payment failed (past due).');
    }
    return verdict('no', on, r, m);
  }
  if (ps.schedules.some((s) => s.state === 'active')) {
    return verdict('no', on, [...reasons, 'An active PaySimple payment plan, with no settled payment yet. An active plan counts as paid.'], []);
  }
  const mismatches = showsPaid ? ['app.colaberry shows paid, but PaySimple has no payment.'] : [];
  if (!ps.paymentsComplete) {
    return verdict('cant_tell', on,
      [...reasons, 'No payment in the part of PaySimple history that could be read, and no active plan. Older payments were not checked.'], mismatches);
  }
  return verdict('payment_pending', on, [...reasons, 'PaySimple has no payment and no active plan for this person.'], mismatches);
}

export function classifyRegisteredUnpaid(enrollments: EnrollmentRecord[], ps: PaySimpleView): Verdict {
  if (enrollments.length === 0) {
    return verdict('no', null, ['No app.colaberry account for this email, so not registered. An Open House signup alone does not count.'], []);
  }
  let lead: string[] = [];
  let e = enrollments[0];
  if (enrollments.length > 1) {
    const live = enrollments.filter((x) => x.status !== 'withdrawn');
    if (live.length !== 1) {
      return verdict('cant_tell', null, [
        `${enrollments.length} app.colaberry accounts share this email and ${live.length} of them ${live.length === 1 ? 'is' : 'are'} not withdrawn. A person has to pick the right one.`,
      ], []);
    }
    e = live[0];
    const other = enrollments.length - 1;
    lead = [`${other} other withdrawn app.colaberry account${other === 1 ? '' : 's'} on this email ${other === 1 ? 'was' : 'were'} set aside; the one live account is judged.`];
  }
  const on = dateOnly(e.registered_at);
  if (isNoChargeAccount(e) && !hasActivePaidPlan(e, ps)) {
    const v = freeAccount(e, ps, on);
    return { ...v, reasons: [...lead, ...v.reasons] };
  }
  return paidTrack(e, ps, on, lead);
}
