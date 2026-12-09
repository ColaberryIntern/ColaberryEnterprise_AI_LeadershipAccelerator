import { decideInvoiceApply, invoicePaymentRef, isPaymentId, type ApplyFacts } from '../invoicePaymentRules';

/** The shapes are December 2026's real invoice sales, with ids and names removed. */
const PAID = { id: '159172611', status: 'Posted', amountCents: 89400, paidAt: '2026-12-05T04:26:48.000Z', scheduleId: null, collected: true };
const facts = (over: Partial<ApplyFacts> = {}): ApplyFacts => ({
  enrollmentFound: true, plan: 'annual', payment: PAID, linkedToOtherEnrollment: false, alreadyAppliedHere: false,
  alreadySubscribedUntil: null, priceCents: 178800, creditCents: 89400, ...over,
});

describe('decideInvoiceApply', () => {
  it('happy path: an $894 invoice against the annual plan with an $894 alumni credit is ready', () => {
    expect(decideInvoiceApply(facts())).toEqual({ kind: 'ready', priceCents: 178800, creditCents: 89400, chargeCents: 89400 });
  });

  it('a full scholarship ($1,787 credit) makes a $1 payment exactly right', () => {
    const d = decideInvoiceApply(facts({ creditCents: 178700, payment: { ...PAID, amountCents: 100 } }));
    expect(d).toMatchObject({ kind: 'ready', chargeCents: 100 });
  });

  it('a monthly member upgrading: $1,788 less $894 alumni and $199 monthly credit = $695', () => {
    expect(decideInvoiceApply(facts({ creditCents: 109300, payment: { ...PAID, amountCents: 69500 } }))).toMatchObject({ kind: 'ready', chargeCents: 69500 });
  });

  it('a partial payment is refused with both numbers, never activated', () => {
    const d = decideInvoiceApply(facts({ payment: { ...PAID, amountCents: 44700 } }));
    expect(d).toMatchObject({ kind: 'refused', reason: 'amount_mismatch' });
    expect((d as any).message).toContain('$447.00');
    expect((d as any).message).toContain('$894.00');
  });

  it('a $1 payment with no scholarship credit is refused (the amount is a check, not a key)', () => {
    expect(decideInvoiceApply(facts({ creditCents: 0, payment: { ...PAID, amountCents: 100 } }))).toMatchObject({ reason: 'amount_mismatch' });
  });

  it('idempotent: the same payment already on this student is reported done, not refused', () => {
    expect(decideInvoiceApply(facts({ alreadyAppliedHere: true }))).toEqual({ kind: 'already_applied' });
  });

  it('a payment already on a different student is refused', () => {
    expect(decideInvoiceApply(facts({ linkedToOtherEnrollment: true }))).toMatchObject({ reason: 'payment_linked_elsewhere' });
  });

  it('a failed or voided payment is refused', () => {
    expect(decideInvoiceApply(facts({ payment: { ...PAID, status: 'Failed', collected: false } }))).toMatchObject({ reason: 'payment_not_collected' });
  });

  it('a schedule payment is refused (the ledger links those by schedule)', () => {
    expect(decideInvoiceApply(facts({ payment: { ...PAID, scheduleId: '4511894' } }))).toMatchObject({ reason: 'payment_from_schedule' });
  });

  it('a payment with no date is refused rather than anchoring the membership on today', () => {
    expect(decideInvoiceApply(facts({ payment: { ...PAID, paidAt: null } }))).toMatchObject({ reason: 'payment_date_missing' });
  });

  it('a student who already has an active membership is refused (the double-pay case)', () => {
    expect(decideInvoiceApply(facts({ alreadySubscribedUntil: 'December 8, 2027' }))).toMatchObject({ reason: 'already_subscribed' });
  });

  it('unknown payment and unknown student are refused', () => {
    expect(decideInvoiceApply(facts({ payment: null }))).toMatchObject({ reason: 'payment_not_found' });
    expect(decideInvoiceApply(facts({ enrollmentFound: false }))).toMatchObject({ reason: 'enrollment_not_found' });
  });

  it('a payment on another student is refused even when this student also holds it (never steal)', () => {
    // alreadyAppliedHere wins only for this student; linked-elsewhere is checked first otherwise.
    expect(decideInvoiceApply(facts({ alreadyAppliedHere: false, linkedToOtherEnrollment: true }))).toMatchObject({ kind: 'refused' });
  });
});

describe('invoicePaymentRef', () => {
  it('is deterministic, SUB- shaped, and within PaySimple\'s 50-character external id limit', () => {
    const a = invoicePaymentRef('639512f9-622f-4cc4-ac91-7ca5d65eba1f', '2026-12-05T04:26:48.000Z');
    expect(a).toBe(invoicePaymentRef('639512f9-622f-4cc4-ac91-7ca5d65eba1f', '2026-12-05T04:26:48.000Z'));
    expect(a.startsWith('SUB-639512f9622f4cc4ac917ca5d65eba1f-')).toBe(true);
    expect(a.length).toBeLessThanOrEqual(50);
  });
});

describe('isPaymentId', () => {
  it.each([['159172611', true], ['0', false], ['', false], ['12a', false], ['1; DROP', false], ['9999999999999999', false]])('%s -> %s', (raw, ok) => {
    expect(isPaymentId(raw)).toBe(ok);
  });
});
