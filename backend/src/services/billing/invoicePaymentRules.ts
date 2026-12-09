/* ------------------------------------------------------------------ */
/*  Apply an invoice payment: the decision, with no I/O.                */
/*                                                                     */
/*  Why: during the December 2026 PaySimple block, staff took sales by  */
/*  sending invoices from the PaySimple dashboard. Our app never started */
/*  those checkouts, so the reconcile job (correctly) never links them, */
/*  and each one waited on an engineer running a script. This lets      */
/*  Admissions apply one named payment to one named student.            */
/*                                                                     */
/*  Attribution is by PAYMENT ID ONLY, typed by a person who is looking  */
/*  at both records. Never email, never amount alone, never customer id  */
/*  (see paysimpleChargeRules.ts: matching on email once marked 46       */
/*  people paid when one was).                                          */
/*                                                                     */
/*  The amount is a CHECK, not a key: the payment must equal the plan    */
/*  price less the credits the student already holds, computed exactly   */
/*  as checkout computes it. A mismatch is refused with both numbers, so */
/*  a partial payment or a wrong plan never activates anyone.            */
/* ------------------------------------------------------------------ */

export type InvoicePlan = 'annual' | 'monthly';

export interface PaymentFacts {
  id: string;
  status: string;
  amountCents: number;
  paidAt: string | null;
  /** Set when a standing PaySimple schedule produced the charge. Those are not invoice payments. */
  scheduleId: string | null;
  collected: boolean;
}

export interface ApplyFacts {
  enrollmentFound: boolean;
  plan: InvoicePlan;
  /** null = PaySimple has no such payment. */
  payment: PaymentFacts | null;
  /** Another enrollment already holds this payment id (subscription or ledger row). */
  linkedToOtherEnrollment: boolean;
  /** A subscription on THIS enrollment already carries this payment id. */
  alreadyAppliedHere: boolean;
  /** Non-null when checkout would refuse a new purchase (already subscribed). */
  alreadySubscribedUntil: string | null;
  priceCents: number;
  creditCents: number;
}

export type RefusalReason =
  | 'enrollment_not_found'
  | 'payment_not_found'
  | 'payment_not_collected'
  | 'payment_from_schedule'
  | 'payment_linked_elsewhere'
  | 'already_subscribed'
  | 'amount_mismatch'
  | 'payment_date_missing';

export type ApplyDecision =
  | { kind: 'ready'; priceCents: number; creditCents: number; chargeCents: number }
  | { kind: 'already_applied' }
  | { kind: 'refused'; reason: RefusalReason; message: string };

const usd = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

/** Decide whether this payment may activate this plan for this student. Pure and total. */
export function decideInvoiceApply(f: ApplyFacts): ApplyDecision {
  const refuse = (reason: RefusalReason, message: string): ApplyDecision => ({ kind: 'refused', reason, message });
  if (!f.enrollmentFound) return refuse('enrollment_not_found', 'No such student.');
  if (!f.payment) return refuse('payment_not_found', 'PaySimple has no payment with that ID. Check the number on the receipt.');
  // Idempotent: applying the same payment twice is a no-op, reported as done.
  if (f.alreadyAppliedHere) return { kind: 'already_applied' };
  if (f.linkedToOtherEnrollment) return refuse('payment_linked_elsewhere', 'That payment is already applied to a different student. Nothing was changed.');
  if (!f.payment.collected) return refuse('payment_not_collected', `PaySimple shows that payment as "${f.payment.status}", so no money was collected. Nothing was changed.`);
  if (f.payment.scheduleId) return refuse('payment_from_schedule', 'That payment came from a recurring PaySimple schedule, not an invoice. Those are matched automatically.');
  if (!f.payment.paidAt) return refuse('payment_date_missing', 'PaySimple did not return a payment date for that payment, so the membership dates cannot be set. Nothing was changed.');
  if (f.alreadySubscribedUntil) return refuse('already_subscribed', `This student already has an active membership (renews ${f.alreadySubscribedUntil}). Nothing was changed.`);
  const chargeCents = f.priceCents - f.creditCents;
  if (f.payment.amountCents !== chargeCents) {
    const credit = f.creditCents > 0 ? ` less ${usd(f.creditCents)} in credits` : '';
    return refuse('amount_mismatch',
      `The payment is ${usd(f.payment.amountCents)}, but the ${f.plan} plan for this student is ${usd(f.priceCents)}${credit} = ${usd(chargeCents)}. ` +
      'Nothing was changed. If this was a partial payment or a special price, ask Ali.');
  }
  return { kind: 'ready', priceCents: f.priceCents, creditCents: f.creditCents, chargeCents };
}

/** The deterministic checkout reference for this payment, in the same SUB- shape checkout uses (<= 50 chars). */
export function invoicePaymentRef(enrollmentId: string, paidAtIso: string): string {
  return `SUB-${enrollmentId.replace(/-/g, '')}-${new Date(paidAtIso).getTime().toString(36)}`;
}

/** PaySimple payment ids are positive integers. Anything else is refused before any call. */
export function isPaymentId(raw: string): boolean {
  return /^[1-9][0-9]{0,14}$/.test(raw);
}
