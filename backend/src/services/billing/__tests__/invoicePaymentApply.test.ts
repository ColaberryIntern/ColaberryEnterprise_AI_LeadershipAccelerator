jest.mock('../../../config/database', () => ({ sequelize: {} }));
jest.mock('../../../models', () => ({ Enrollment: {}, Subscription: {} }));
jest.mock('../../paysimpleService', () => ({ getPayment: jest.fn() }));
jest.mock('../../subscriptionService', () => ({
  activateByRef: jest.fn(),
  PLANS: { annual: { amount_cents: 178800 }, monthly: { amount_cents: 19900 } },
}));

import { applyInvoicePayment, type InvoiceApplyDeps } from '../invoicePaymentApply';

const EID = '639512f9-622f-4cc4-ac91-7ca5d65eba1f';
const NOW = Date.parse('2026-12-08T18:00:00Z');
const PAYMENT = { id: '159172611', status: 'Posted', amountCents: 89400, paidAt: '2026-12-05T04:26:48.000Z', scheduleId: null, collected: true };

function deps(over: Partial<InvoiceApplyDeps> = {}): InvoiceApplyDeps & { activate: jest.Mock } {
  return {
    findEnrollment: jest.fn(async (id: string) => (id === EID ? { id, full_name: 'Test Student' } : null)),
    fetchPayment: jest.fn(async () => PAYMENT),
    paymentHolders: jest.fn(async () => []),
    activeRows: jest.fn(async () => []),
    creditCents: jest.fn(async () => 89400),
    activate: jest.fn(async () => ({ memberUntil: '2027-12-05T04:26:48.000Z' })),
    ...over,
  } as any;
}
const input = (over = {}) => ({ enrollmentId: EID, paymentId: '159172611', plan: 'annual' as const, confirm: false, actorEmail: 'staff@example.test', ...over });

let logSpy: jest.SpyInstance;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => logSpy.mockRestore());

describe('applyInvoicePayment', () => {
  it('preview reads everything and writes nothing', async () => {
    const d = deps();
    const r = await applyInvoicePayment(input(), d, NOW);
    expect(r).toMatchObject({ outcome: 'preview', price_cents: 178800, credit_cents: 89400, payment: { id: '159172611', amount_cents: 89400 } });
    expect(d.activate).not.toHaveBeenCalled();
  });

  it('confirm activates once, through the deterministic ref, anchored on the payment date', async () => {
    const d = deps();
    const r = await applyInvoicePayment(input({ confirm: true }), d, NOW);
    expect(r.outcome).toBe('applied');
    expect(r.member_until).toBe('2027-12-05T04:26:48.000Z');
    expect(d.activate).toHaveBeenCalledTimes(1);
    const args = d.activate.mock.calls[0][0];
    expect(args).toMatchObject({ enrollmentId: EID, plan: 'annual', priceCents: 178800, creditCents: 89400, payment: PAYMENT });
    expect(args.ref).toMatch(/^SUB-639512f9622f4cc4ac917ca5d65eba1f-/);
  });

  it('replay: the same payment a second time is already_applied and writes nothing', async () => {
    const d = deps({ paymentHolders: jest.fn(async () => [EID]) });
    const r = await applyInvoicePayment(input({ confirm: true }), d, NOW);
    expect(r.outcome).toBe('already_applied');
    expect(d.activate).not.toHaveBeenCalled();
  });

  it('PaySimple down: gateway_unavailable, nothing checked, nothing written', async () => {
    const d = deps({ fetchPayment: jest.fn(async () => { throw new Error('403 Cloudflare'); }) });
    const r = await applyInvoicePayment(input({ confirm: true }), d, NOW);
    expect(r.outcome).toBe('gateway_unavailable');
    expect(d.activate).not.toHaveBeenCalled();
  });

  it('a wrong amount is refused even with confirm=true', async () => {
    const d = deps({ fetchPayment: jest.fn(async () => ({ ...PAYMENT, amountCents: 44700 })) });
    const r = await applyInvoicePayment(input({ confirm: true }), d, NOW);
    expect(r).toMatchObject({ outcome: 'refused', reason: 'amount_mismatch' });
    expect(d.activate).not.toHaveBeenCalled();
  });

  it('an active member is refused through the same guard checkout uses', async () => {
    const d = deps({ activeRows: jest.fn(async () => [{ plan: 'annual', status: 'active', current_period_end: '2027-12-08T00:00:00Z' }]) });
    const r = await applyInvoicePayment(input({ confirm: true }), d, NOW);
    expect(r).toMatchObject({ outcome: 'refused', reason: 'already_subscribed' });
    expect(d.activate).not.toHaveBeenCalled();
  });

  it('an unknown student never calls PaySimple', async () => {
    const d = deps();
    const r = await applyInvoicePayment(input({ enrollmentId: '00000000-0000-0000-0000-000000000000' }), d, NOW);
    expect(r).toMatchObject({ outcome: 'refused', reason: 'enrollment_not_found' });
    expect(d.fetchPayment).not.toHaveBeenCalled();
  });

  it('an activation failure is logged with its class and rethrown (the route answers 500)', async () => {
    const d = deps({ activate: jest.fn(async () => { const e = new Error('db gone'); e.name = 'SequelizeConnectionError'; throw e; }) as any });
    await expect(applyInvoicePayment(input({ confirm: true }), d, NOW)).rejects.toThrow('db gone');
    expect(logSpy.mock.calls.some((c) => String(c[0]).includes('"error_class":"SequelizeConnectionError"'))).toBe(true);
  });
});
