/* ------------------------------------------------------------------ */
/*  Apply an invoice payment to a student: the I/O around the rules.   */
/*                                                                     */
/*  Two steps, both from the same call: confirm=false reads everything  */
/*  and says what WOULD happen (writes nothing); confirm=true does it.  */
/*  The write is the governed activation path checkout itself uses:     */
/*  one pending subscription row keyed on a deterministic SUB- ref,     */
/*  then activateByRef, which grants membership, places the cohort and  */
/*  consumes the credits. The ledger sync then links the payment by     */
/*  subscription, so it counts as app revenue the same way checkout's do.*/
/*                                                                     */
/*  Failure modes handled: PaySimple unreachable (nothing written,      */
/*  'gateway_unavailable'); a double click (the unique payment_ref and  */
/*  activateByRef's own idempotency make the second a no-op); a payment */
/*  already on another student, uncollected, from a schedule, or of the */
/*  wrong amount (refused, nothing written).                            */
/*  Not handled: a payment that is refunded AFTER it was applied. That  */
/*  is the refund flow's job, as it is for a checkout payment.          */
/* ------------------------------------------------------------------ */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { Enrollment, Subscription } from '../../models';
import { getPayment } from '../paysimpleService';
import { isCollected } from '../paymentSyncService';
import { availableCreditRows, creditApplyTarget, selectCreditsUpTo } from '../accountCreditService';
import { activateByRef, PLANS } from '../subscriptionService';
import { checkoutBlock } from './checkoutGuard';
import { decideInvoiceApply, invoicePaymentRef, type ApplyFacts, type InvoicePlan, type PaymentFacts, type RefusalReason } from './invoicePaymentRules';

export interface InvoiceApplyInput {
  enrollmentId: string;
  paymentId: string;
  plan: InvoicePlan;
  confirm: boolean;
  actorEmail: string;
}

export interface InvoiceApplyResult {
  outcome: 'preview' | 'applied' | 'already_applied' | 'refused' | 'gateway_unavailable';
  reason: RefusalReason | null;
  message: string;
  payment: { id: string; amount_cents: number; status: string; paid_at: string | null } | null;
  price_cents: number | null;
  credit_cents: number | null;
  member_until: string | null;
}

export interface InvoiceApplyDeps {
  findEnrollment(id: string): Promise<{ id: string; full_name: string | null } | null>;
  fetchPayment(paymentId: string): Promise<PaymentFacts | null>;
  paymentHolders(paymentId: string): Promise<string[]>;
  activeRows(enrollmentId: string): Promise<Array<{ plan: string; status: string; current_period_end: Date | string | null; paysimple_schedule_id?: string | null }>>;
  creditCents(enrollmentId: string, plan: InvoicePlan, priceCents: number, nowMs: number): Promise<number>;
  activate(args: { enrollmentId: string; plan: InvoicePlan; ref: string; priceCents: number; creditCents: number; payment: PaymentFacts; nowMs: number }): Promise<{ memberUntil: string | null }>;
}

/** PaySimple says "no such payment" as a 404. Anything else is the gateway failing, which is not the same answer. */
function isNotFound(err: unknown): boolean {
  const e = err as { status?: number; message?: string };
  return e?.status === 404 || /\b404\b/.test(String(e?.message ?? ''));
}

export const defaultDeps: InvoiceApplyDeps = {
  async findEnrollment(id) {
    const e = await Enrollment.findByPk(id);
    return e ? { id: e.id, full_name: e.full_name ?? null } : null;
  },
  async fetchPayment(paymentId) {
    try {
      const p = await getPayment(paymentId);
      return {
        id: String(p.Id),
        status: String(p.Status ?? ''),
        amountCents: Math.round(Number(p.Amount) * 100),
        paidAt: p.PaymentDate ? new Date(p.PaymentDate).toISOString() : null,
        scheduleId: p.RecurringScheduleId ? String(p.RecurringScheduleId) : null,
        collected: isCollected(p.Status),
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  },
  async paymentHolders(paymentId) {
    const rows = await sequelize.query<{ enrollment_id: string }>(
      `SELECT enrollment_id FROM subscriptions WHERE paysimple_payment_id = :pid
       UNION SELECT enrollment_id FROM paysimple_charges WHERE paysimple_payment_id = :pid AND enrollment_id IS NOT NULL`,
      { replacements: { pid: paymentId }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => String(r.enrollment_id));
  },
  async activeRows(enrollmentId) {
    const rows = await Subscription.findAll({ where: { enrollment_id: enrollmentId, status: 'active' } });
    return (rows || []).map((r: any) => ({ plan: r.plan, status: r.status, current_period_end: r.current_period_end, paysimple_schedule_id: r.paysimple_schedule_id ?? null }));
  },
  async creditCents(enrollmentId, plan, priceCents, nowMs) {
    // Exactly checkout's computation (subscriptionService.startCheckout), so the two can never disagree.
    const rows = await availableCreditRows(enrollmentId, plan, nowMs);
    return selectCreditsUpTo(rows, creditApplyTarget(priceCents)).appliedCents;
  },
  async activate({ enrollmentId, plan, ref, priceCents, creditCents, payment, nowMs }) {
    const now = new Date(nowMs);
    // The unique payment_ref makes a double click create one row, not two.
    await Subscription.findOrCreate({
      where: { payment_ref: ref },
      defaults: { enrollment_id: enrollmentId, plan, status: 'pending', amount_cents: priceCents, applied_credit_cents: creditCents, payment_ref: ref, created_at: now, updated_at: now } as any,
    });
    const sub = await activateByRef(ref, { paymentId: payment.id, amount: payment.amountCents / 100, paidAt: payment.paidAt ?? undefined }, nowMs);
    const end = sub?.current_period_end ? new Date(sub.current_period_end as any).toISOString() : null;
    return { memberUntil: end };
  },
};

function log(event: string, outcome: string, ctx: Record<string, unknown>, errorClass?: string): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: outcome === 'failure' ? 'error' : 'info', service: 'backend', event,
    outcome, ...(errorClass ? { error_class: errorClass } : {}), context: ctx }));
}

const DATE = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' });

/** Preview or apply one PaySimple payment to one student's membership. Never throws for an expected outcome. */
export async function applyInvoicePayment(input: InvoiceApplyInput, deps: InvoiceApplyDeps = defaultDeps, nowMs: number = Date.now()): Promise<InvoiceApplyResult> {
  const ctx = { enrollment_id: input.enrollmentId, payment_id: input.paymentId, plan: input.plan, confirm: input.confirm, actor: input.actorEmail };
  const base: InvoiceApplyResult = { outcome: 'refused', reason: null, message: '', payment: null, price_cents: null, credit_cents: null, member_until: null };

  const enrollment = await deps.findEnrollment(input.enrollmentId);
  let payment: PaymentFacts | null = null;
  if (enrollment) {
    try { payment = await deps.fetchPayment(input.paymentId); }
    catch (err: any) {
      log('invoice_payment_apply', 'failure', ctx, 'UpstreamUnavailable');
      return { ...base, outcome: 'gateway_unavailable', message: 'PaySimple did not answer, so nothing was checked or changed. Try again in a few minutes.' };
    }
  }
  const priceCents = PLANS[input.plan].amount_cents;
  const holders = payment ? await deps.paymentHolders(payment.id) : [];
  const active = enrollment ? await deps.activeRows(enrollment.id) : [];
  const block = checkoutBlock(active, nowMs);
  const creditCents = enrollment ? await deps.creditCents(enrollment.id, input.plan, priceCents, nowMs) : 0;

  const facts: ApplyFacts = {
    enrollmentFound: !!enrollment,
    plan: input.plan,
    payment,
    linkedToOtherEnrollment: holders.some((h) => h !== input.enrollmentId),
    alreadyAppliedHere: holders.includes(input.enrollmentId),
    alreadySubscribedUntil: block ? (block.renews_on ? DATE(block.renews_on) : 'on its own schedule') : null,
    priceCents,
    creditCents,
  };
  const decision = decideInvoiceApply(facts);
  const shown = payment ? { id: payment.id, amount_cents: payment.amountCents, status: payment.status, paid_at: payment.paidAt } : null;

  if (decision.kind === 'already_applied') {
    log('invoice_payment_apply', 'success', { ...ctx, result: 'already_applied' });
    return { ...base, outcome: 'already_applied', message: 'That payment is already applied to this student. Nothing more to do.', payment: shown };
  }
  if (decision.kind === 'refused') {
    log('invoice_payment_apply', 'success', { ...ctx, result: 'refused', reason: decision.reason });
    return { ...base, reason: decision.reason, message: decision.message, payment: shown, price_cents: priceCents, credit_cents: creditCents };
  }
  const priced = { payment: shown, price_cents: decision.priceCents, credit_cents: decision.creditCents };
  if (!input.confirm) {
    return { ...base, ...priced, outcome: 'preview',
      message: `Ready: this payment matches the ${input.plan} plan for ${enrollment?.full_name || 'this student'}. Press Apply to turn on their membership.` };
  }
  const ref = invoicePaymentRef(input.enrollmentId, payment!.paidAt!);
  try {
    const { memberUntil } = await deps.activate({ enrollmentId: input.enrollmentId, plan: input.plan, ref, priceCents: decision.priceCents, creditCents: decision.creditCents, payment: payment!, nowMs });
    log('invoice_payment_apply', 'success', { ...ctx, result: 'applied', payment_ref: ref });
    return { ...base, ...priced, outcome: 'applied', member_until: memberUntil,
      message: `Done. ${enrollment?.full_name || 'The student'} is now a member${memberUntil ? ` until ${DATE(memberUntil)}` : ''}.` };
  } catch (err: any) {
    log('invoice_payment_apply', 'failure', { ...ctx, message: String(err?.message ?? '').slice(0, 200) }, err?.name || 'UnknownError');
    throw err;
  }
}
