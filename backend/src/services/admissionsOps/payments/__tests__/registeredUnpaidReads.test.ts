/**
 * The reads: GET only, the exact-email guard, the fallback when the full history cannot be read, and every failure
 * turning into 'unavailable' (which the classifier reports as "Can't tell").
 */
const apiRequest = jest.fn();
jest.mock('../../../paysimpleService', () => {
  const actual = jest.requireActual('../../../paysimpleErrors');
  return { apiRequest: (...a: unknown[]) => apiRequest(...a), PaySimpleError: actual.PaySimpleError };
});
jest.mock('../../../../models/Enrollment', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../../models/Subscription', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../../config/env', () => ({ env: { paysimpleApiUser: 'configured' } }));

import EnrollmentModel from '../../../../models/Enrollment';
import SubscriptionModel from '../../../../models/Subscription';
import { PaySimpleError } from '../../../paysimpleErrors';
import { readPaySimple, readPerson, liveReadDeps, type PaySimpleGet, type ReadDeps } from '../registeredUnpaidReads';

type Routes = Record<string, unknown | (() => unknown)>;
function fakeGet(routes: Routes) {
  const calls: string[] = [];
  const get: PaySimpleGet = async <T>(path: string): Promise<T> => {
    calls.push(path);
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    if (!key) throw new PaySimpleError(`no route ${path}`, 'ValidationError', 404);
    const v = routes[key];
    return (typeof v === 'function' ? (v as () => unknown)() : v) as T;
  };
  return { get, calls };
}
const customer = (Id: number, Email: string) => ({ Id, Email, FirstName: 'X', LastName: 'Y' });

describe('readPaySimple', () => {
  it('not configured: unavailable as NotConnected, and no call is made', async () => {
    expect(await readPaySimple(null, 'a@b.co', [])).toEqual({ kind: 'unavailable', error_class: 'NotConnected' });
  });

  it('keeps only exact email matches, plus the id linked on the enrollment', async () => {
    const { get, calls } = fakeGet({
      '/v4/customer?email=': [customer(11, 'A@B.co'), customer(12, 'other@b.co')],
      '/v4/customer/11/payments': [{ Id: 1, Status: 'Settled', Amount: 5, PaymentDate: '2026-07-20' }],
      '/v4/customer/77/payments': [],
      '/v4/customer/11/recurringpayments': [],
      '/v4/customer/77/recurringpayments': [{ ScheduleStatus: 'Active' }],
    });
    const v = await readPaySimple(get, 'a@b.co', ['77']);
    expect(calls.some((c) => c.includes('/v4/customer/12/'))).toBe(false);
    expect(v).toMatchObject({ kind: 'read', paymentsComplete: true, payments: [{ status: 'Settled', date: '2026-07-20' }] });
    expect(v.kind === 'read' && v.schedules.map((s) => s.state)).toEqual(['active']);
    expect(v.kind === 'read' && v.notes[0]).toMatch(/2 PaySimple customers/);
  });

  it('no matching customer: no_customer', async () => {
    const { get } = fakeGet({ '/v4/customer?email=': [customer(12, 'other@b.co')] });
    expect(await readPaySimple(get, 'a@b.co', [])).toEqual({ kind: 'no_customer' });
  });

  it('full history fails: falls back to the newest account payments and says so', async () => {
    const { get } = fakeGet({
      '/v4/customer?email=': [customer(11, 'a@b.co')],
      '/v4/payment?': [{ Id: 1, Status: 'Settled', CustomerId: 11, PaymentDate: '2026-08-01' }, { Id: 2, Status: 'Settled', CustomerId: 99 }],
      '/v4/customer/11/recurringpayments': [],
    });
    const v = await readPaySimple(get, 'a@b.co', []);
    expect(v).toMatchObject({ kind: 'read', paymentsComplete: true, payments: [{ status: 'Settled' }] });
    expect(v.kind === 'read' && v.notes.join(' ')).toMatch(/could not be read \(ValidationError\)/);
  });

  it('fallback window full on every page: history marked incomplete', async () => {
    const page = Array.from({ length: 200 }, (_, i) => ({ Id: i, Status: 'Settled', CustomerId: 5 }));
    const { get, calls } = fakeGet({ '/v4/customer?email=': [customer(11, 'a@b.co')], '/v4/payment?': page, '/v4/customer/11/recurringpayments': [] });
    const v = await readPaySimple(get, 'a@b.co', []);
    expect(v).toMatchObject({ kind: 'read', paymentsComplete: false, payments: [] });
    expect(calls.filter((c) => c.startsWith('/v4/payment?'))).toHaveLength(3);
  });

  it.each([
    ['AuthError', new PaySimpleError('401', 'AuthError', 401)],
    ['UpstreamUnavailable', new Error('socket hang up')],
  ])('a failure on the customer search is unavailable (%s)', async (cls, err) => {
    const { get } = fakeGet({ '/v4/customer?email=': () => { throw err; } });
    expect(await readPaySimple(get, 'a@b.co', [])).toEqual({ kind: 'unavailable', error_class: cls });
  });

  it('a malformed schedule list is a ContractViolation, not a silent empty list', async () => {
    const { get } = fakeGet({ '/v4/customer?email=': [customer(11, 'a@b.co')], '/v4/customer/11/payments': [], '/v4/customer/11/recurringpayments': { nope: 1 } });
    expect(await readPaySimple(get, 'a@b.co', [])).toEqual({ kind: 'unavailable', error_class: 'ContractViolation' });
  });

  it('ignores a linked id that is not a PaySimple id', async () => {
    const { get, calls } = fakeGet({ '/v4/customer?email=': [] });
    expect(await readPaySimple(get, 'a@b.co', ['1; DROP', 'abc'])).toEqual({ kind: 'no_customer' });
    expect(calls).toEqual(['/v4/customer?email=a%40b.co']);
  });
});

describe('readPerson', () => {
  const deps = (rows: Awaited<ReturnType<ReadDeps['findEnrollments']>>, get: PaySimpleGet | null = null): ReadDeps =>
    ({ findEnrollments: jest.fn().mockResolvedValue(rows), paysimpleGet: get });

  it('a malformed email reads nothing', async () => {
    const d = deps([]);
    expect(await readPerson('not-an-email', d)).toEqual({ enrollments: [], paysimple: { kind: 'no_customer' } });
    expect(d.findEnrollments).not.toHaveBeenCalled();
  });

  it('lower-cases the email and drops the PaySimple id from what it returns', async () => {
    const d = deps([{ status: 'active', enrollment_type: 'standard', tier: 'member', comp_seat: false, paid_plan: false, payment_status: 'paid', registered_at: null, paysimple_customer_id: '42' }]);
    const r = await readPerson('  A@B.co ', d);
    expect(d.findEnrollments).toHaveBeenCalledWith('a@b.co');
    expect(r.enrollments[0]).not.toHaveProperty('paysimple_customer_id');
  });
});

describe('the live enrollment read', () => {
  const Enrollment = EnrollmentModel as unknown as { findAll: jest.Mock };
  const Subscription = SubscriptionModel as unknown as { findAll: jest.Mock };
  const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
  const enrollment = row({ id: 'e1', status: 'active', enrollment_type: 'explorer', tier: 'member', payment_status: 'paid', paysimple_customer_id: null, created_at: '2026-11-09T12:00:00Z' });

  it('marks a live monthly or annual subscription as a paid plan, and a live comp row as a $0 seat', async () => {
    Enrollment.findAll.mockResolvedValue([enrollment]);
    Subscription.findAll.mockResolvedValue([row({ plan: 'monthly' }), row({ plan: 'comp' })]);
    const [e] = await liveReadDeps.findEnrollments('a@b.co');
    expect(e).toMatchObject({ paid_plan: true, comp_seat: true, registered_at: '2026-11-09T12:00:00.000Z' });
    expect(Subscription.findAll.mock.calls[0][0].where.enrollment_id).toBe('e1');
  });

  it('no live subscription: neither a paid plan nor a $0 seat', async () => {
    Enrollment.findAll.mockResolvedValue([enrollment]);
    Subscription.findAll.mockResolvedValue([]);
    const [e] = await liveReadDeps.findEnrollments('a@b.co');
    expect(e).toMatchObject({ paid_plan: false, comp_seat: false });
  });
});

describe('the live PaySimple dependency', () => {
  it('only ever sends GET', async () => {
    apiRequest.mockResolvedValue([]);
    await liveReadDeps.paysimpleGet!('/v4/customer?email=a%40b.co');
    expect(apiRequest).toHaveBeenCalledWith('GET', '/v4/customer?email=a%40b.co');
    expect(apiRequest.mock.calls.every(([m]) => m === 'GET')).toBe(true);
  });
});
