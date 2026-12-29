/**
 * The classifier against the step 1 run log (an intern and the admissions lead, 21 Dec 2026: 10 people, all 10 agreed).
 * Each person is rebuilt from the judgment calls in that log, with no name, email or amount. The checker passes step 2's
 * bar only if it gives the admissions lead's answer for every one, and flags the same app.colaberry vs PaySimple disagreements.
 */
import { classifyRegisteredUnpaid, isRealPayment, type EnrollmentRecord, type PaySimpleView } from '../registeredUnpaid';

const paidTrack = (over: Partial<EnrollmentRecord> = {}): EnrollmentRecord =>
  ({ status: 'active', enrollment_type: 'standard', tier: 'member', comp_seat: false, paid_plan: false, payment_status: 'paid', registered_at: '2026-07-17T15:00:00Z', ...over });
const explorer = (over: Partial<EnrollmentRecord> = {}): EnrollmentRecord =>
  ({ status: 'active', enrollment_type: 'explorer', tier: 'guest', comp_seat: false, paid_plan: false, payment_status: 'pending', registered_at: '2026-12-02T15:00:00Z', ...over });
const read = (payments: Array<[string, string | null]>, over: Partial<Extract<PaySimpleView, { kind: 'read' }>> = {}): PaySimpleView =>
  ({ kind: 'read', payments: payments.map(([status, date]) => ({ status, date })), paymentsComplete: true, schedules: [], notes: [], ...over });
const NONE: PaySimpleView = { kind: 'no_customer' };
const active = { state: 'active' as const, evidence: 'ScheduleStatus=Active' };

describe('the 10 people from the step 1 run log', () => {
  const cases: Array<[string, EnrollmentRecord, PaySimpleView, string, number]> = [
    ['Person 1', paidTrack(), read([['Settled', '2026-07-20'], ['Settled', '2026-08-20']]), 'No', 0],
    ['Person 2', paidTrack(), read([['Settled', '2026-07-25']]), 'No', 0],
    ['Person 3: shows paid, nothing in PaySimple', paidTrack(), NONE, 'Yes, enrolled and payment pending', 1],
    ['Person 4: one payment, paid once in PaySimple', paidTrack(), read([['Settled', '2026-07-10']]), 'No', 0],
    ['Person 5: free account showing pending', explorer(), NONE, 'Yes, $0 account', 1],
    ['Person 6: free, withdrawn, but PaySimple has a payment', explorer({ status: 'withdrawn', registered_at: '2026-07-18T15:00:00Z' }),
      read([['Settled', '2026-07-19']]), 'Yes, $0 account', 2],
    ['Person 7', paidTrack({ payment_status: 'pending' }), read([['Settled', '2026-11-15']]), 'No', 0],
    ['Person 8: last payment failed (past due)', paidTrack(), read([['Settled', '2026-10-08'], ['Failed', '2026-11-08']]), 'No', 1],
    ['Person 9: shows paid, customer has no payment', paidTrack(), read([]), 'Yes, enrolled and payment pending', 1],
    ['Person 10: months of missed payments', paidTrack(), read([['Settled', '2026-07-10'], ['Failed', '2026-09-10'], ['Returned', '2026-10-10']]), 'No', 1],
  ];
  it.each(cases)('%s', (_name, e, ps, label, mismatches) => {
    const v = classifyRegisteredUnpaid([e], ps);
    expect(v.label).toBe(label);
    expect(v.mismatches).toHaveLength(mismatches);
    expect(v.reasons.length).toBeGreaterThan(0);
  });
  it('totals match the run log: 2 free, 2 pending, 6 No, 0 Can\'t tell', () => {
    const tally = cases.map(([, e, ps]) => classifyRegisteredUnpaid([e], ps).answer)
      .reduce<Record<string, number>>((t, a) => ({ ...t, [a]: (t[a] ?? 0) + 1 }), {});
    expect(tally).toEqual({ no: 6, payment_pending: 2, free_account: 2 });
  });
});

describe('never decided by the platform\'s own payment field', () => {
  it('shows paid but PaySimple has nothing: pending, with a mismatch', () => {
    const v = classifyRegisteredUnpaid([paidTrack()], read([]));
    expect(v.answer).toBe('payment_pending');
    expect(v.mismatches[0]).toMatch(/shows paid, but PaySimple has no payment/);
  });
  it('shows pending but PaySimple has a payment: No, and no false mismatch', () => {
    expect(classifyRegisteredUnpaid([paidTrack({ payment_status: 'pending' })], read([['Posted', '2026-12-01']])).answer).toBe('no');
  });
});

describe('Can\'t tell instead of a guess', () => {
  it('PaySimple unreadable', () => {
    const v = classifyRegisteredUnpaid([paidTrack()], { kind: 'unavailable', error_class: 'TimeoutError' });
    expect(v.answer).toBe('cant_tell');
    expect(v.reasons.join(' ')).toMatch(/TimeoutError/);
  });
  it('only part of the history was readable and it holds no payment', () => {
    expect(classifyRegisteredUnpaid([paidTrack()], read([], { paymentsComplete: false })).answer).toBe('cant_tell');
  });
  it('more than one account on the email', () => {
    expect(classifyRegisteredUnpaid([paidTrack(), explorer()], NONE).answer).toBe('cant_tell');
  });
  it('a free account needs no PaySimple read, so PaySimple being down does not matter', () => {
    expect(classifyRegisteredUnpaid([explorer()], { kind: 'unavailable', error_class: 'AuthError' }).answer).toBe('free_account');
  });
});

describe('no-charge accounts that are not Explorers', () => {
  it('an older portal account (standard type, guest tier) is a $0 account, not payment pending', () => {
    const v = classifyRegisteredUnpaid([paidTrack({ tier: 'guest', payment_status: 'pending' })], NONE);
    expect(v.answer).toBe('free_account');
    expect(v.reasons[0]).toMatch(/Guest-tier/);
  });
  it('a granted comp seat is a $0 account, even with no PaySimple customer', () => {
    const v = classifyRegisteredUnpaid([paidTrack({ comp_seat: true, payment_status: null })], NONE);
    expect(v.answer).toBe('free_account');
    expect(v.reasons[0]).toMatch(/comp subscription/);
  });
  it('a member-tier standard enrollment with no seat is still a paid track', () => {
    expect(classifyRegisteredUnpaid([paidTrack({ payment_status: null })], NONE).answer).toBe('payment_pending');
  });
});

/**
 * The 29 Dec 2026 retest on the real records (record shapes only, no name, email or amount). Before these two rules the
 * checker agreed with the step 1 answers for 3 of 10; these are the people the rules were written for.
 */
describe('several accounts on one email: the one live account is judged', () => {
  const withdrawn = (base: EnrollmentRecord) => ({ ...base, status: 'withdrawn' });
  it('a paid account plus a withdrawn Explorer: judged on the paid one (retest Person 1)', () => {
    const v = classifyRegisteredUnpaid([paidTrack(), withdrawn(explorer())], read([['Settled', '2026-07-28']]));
    expect(v.answer).toBe('no');
    expect(v.registered_on).toBe('2026-07-17');
    expect(v.reasons[0]).toMatch(/1 other withdrawn app\.colaberry account on this email was set aside/);
  });
  it('the live account\'s only payment was reversed and refunded: payment pending (retest Person 4)', () => {
    const v = classifyRegisteredUnpaid([paidTrack({ paid_plan: true }), withdrawn(paidTrack()), withdrawn(explorer())],
      read([['Reversed', '2026-07-17'], ['RefundSettled', '2026-07-22']]));
    expect(v.answer).toBe('payment_pending');
    expect(v.reasons[0]).toMatch(/2 other withdrawn app\.colaberry accounts on this email were set aside/);
    expect(v.mismatches[0]).toMatch(/shows paid, but PaySimple has no payment/);
  });
  it('a withdrawn $0 account does not hide the live paid one (retest Person 6)', () => {
    const v = classifyRegisteredUnpaid([withdrawn(paidTrack()), withdrawn(paidTrack()), paidTrack(), withdrawn(explorer())],
      read([['Settled', '2026-07-17']]));
    expect(v.answer).toBe('no');
  });
  it('a live $0 account next to a withdrawn one is still a $0 account, with the set-aside reason first', () => {
    const v = classifyRegisteredUnpaid([withdrawn(paidTrack()), explorer()], NONE);
    expect(v.answer).toBe('free_account');
    expect(v.reasons[0]).toMatch(/set aside/);
  });
  it('two live accounts is still Can\'t tell', () => {
    const v = classifyRegisteredUnpaid([paidTrack(), paidTrack({ registered_at: '2026-08-01T00:00:00Z' }), withdrawn(explorer())], NONE);
    expect(v.answer).toBe('cant_tell');
    expect(v.reasons[0]).toMatch(/3 app\.colaberry accounts share this email and 2 of them are not withdrawn/);
  });
  it('every account withdrawn is still Can\'t tell', () => {
    const v = classifyRegisteredUnpaid([withdrawn(paidTrack()), withdrawn(explorer())], read([['Settled', '2026-07-28']]));
    expect(v.answer).toBe('cant_tell');
    expect(v.reasons[0]).toMatch(/0 of them are not withdrawn/);
  });
});

describe('an active paid plan beats a $0 label', () => {
  it('an Explorer with a live paid plan and no PaySimple payment: payment pending (retest Persons 7 and 9)', () => {
    const v = classifyRegisteredUnpaid([explorer({ paid_plan: true, payment_status: 'paid' })], read([]));
    expect(v.answer).toBe('payment_pending');
    expect(v.reasons[0]).toMatch(/Marked as an Explorer account, but it also has an active paid plan in app\.colaberry/);
    expect(v.mismatches).toEqual(['app.colaberry shows paid, but PaySimple has no payment.']);
  });
  it('a comp seat with an active PaySimple plan whose last draw bounced: No, past due (retest Person 8)', () => {
    const v = classifyRegisteredUnpaid([paidTrack({ comp_seat: true })],
      read([['Settled', '2026-11-08'], ['ReverseNSF', '2026-12-08']], { schedules: [active] }));
    expect(v.answer).toBe('no');
    expect(v.reasons[0]).toMatch(/Has a granted \$0 seat, but it also has an active PaySimple payment plan/);
    expect(v.mismatches[0]).toMatch(/latest PaySimple payment failed/);
  });
  it('a guest-tier account with a live paid plan is judged as paid', () => {
    expect(classifyRegisteredUnpaid([paidTrack({ tier: 'guest', paid_plan: true })], read([['Settled', '2026-12-01']])).answer).toBe('no');
  });
  it('a one-off PaySimple payment alone does not override the label (the Person 6 call stands)', () => {
    expect(classifyRegisteredUnpaid([explorer()], read([['Settled', '2026-07-19']])).answer).toBe('free_account');
  });
  it('a suspended or unknown PaySimple plan does not override the label', () => {
    const ps = read([], { schedules: [{ state: 'inactive', evidence: 'ScheduleStatus=Suspended' }, { state: 'unknown', evidence: 'x' }] });
    expect(classifyRegisteredUnpaid([paidTrack({ comp_seat: true })], ps).answer).toBe('free_account');
  });
  it('PaySimple unreadable on a $0-labeled account with a live paid plan: Can\'t tell, not $0', () => {
    expect(classifyRegisteredUnpaid([explorer({ paid_plan: true })], { kind: 'unavailable', error_class: 'TimeoutError' }).answer).toBe('cant_tell');
  });
});

describe('boundaries', () => {
  it('no account at all is No (an Open House signup alone does not count)', () => {
    const v = classifyRegisteredUnpaid([], NONE);
    expect(v.answer).toBe('no');
    expect(v.registered_on).toBeNull();
  });
  it('an active plan with no settled payment yet counts as paid', () => {
    expect(classifyRegisteredUnpaid([paidTrack()], read([], { schedules: [active] })).answer).toBe('no');
  });
  it('an unknown or suspended plan does not count as paid', () => {
    const ps = read([], { schedules: [{ state: 'unknown', evidence: 'x' }, { state: 'inactive', evidence: 'ScheduleStatus=Suspended' }] });
    expect(classifyRegisteredUnpaid([paidTrack()], ps).answer).toBe('payment_pending');
  });
  it('refunded, voided and failed payments are not real payments', () => {
    expect(classifyRegisteredUnpaid([paidTrack()], read([['Refunded', '2026-08-01'], ['Voided', '2026-08-02'], ['Failed', '2026-08-03']])).answer)
      .toBe('payment_pending');
    expect(['Settled', 'posted', ' Authorized '].every((s) => isRealPayment({ status: s, date: null }))).toBe(true);
  });
  it('an undated payment never poses as the latest one', () => {
    const v = classifyRegisteredUnpaid([paidTrack()], read([['Failed', null], ['Settled', '2026-08-01']]));
    expect(v.mismatches).toHaveLength(0);
  });
  it('registration date is the date only, and read notes become reasons', () => {
    const v = classifyRegisteredUnpaid([paidTrack()], read([['Settled', '2026-07-20']], { notes: ['2 PaySimple customers match this person; all of them were read.'] }));
    expect(v.registered_on).toBe('2026-07-17');
    expect(v.reasons).toContain('2 PaySimple customers match this person; all of them were read.');
  });
  it('is deterministic: the same input gives the same verdict', () => {
    const ps = read([['Settled', '2026-10-08'], ['Failed', '2026-11-08']]);
    expect(classifyRegisteredUnpaid([paidTrack()], ps)).toEqual(classifyRegisteredUnpaid([paidTrack()], ps));
  });
});
