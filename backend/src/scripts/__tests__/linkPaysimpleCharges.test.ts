jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn(), close: jest.fn() } }));
jest.mock('../../services/paysimpleService', () => ({ getPayment: jest.fn() }));

import { parseRequests, refusalReason } from '../linkPaysimpleCharges';

const ENR = '11111111-2222-4333-8444-555555555555';
const member = { customerIds: ['43728431'], priceCents: [19900, 14900] };

describe('linkPaysimpleCharges', () => {
  it('accepts a well-formed request list', () => {
    expect(parseRequests([{ paymentId: '155621427', enrollmentId: ENR, subscriptionId: null, note: 'id overwritten by a renewal' }]))
      .toEqual([{ paymentId: '155621427', enrollmentId: ENR, subscriptionId: null, note: 'id overwritten by a renewal' }]);
  });

  it.each([
    ['empty list', []],
    ['not a list', { paymentId: '1' }],
    ['non-numeric payment id', [{ paymentId: '12a', enrollmentId: ENR, note: 'long enough note' }]],
    ['bad enrollment id', [{ paymentId: '1', enrollmentId: 'x', note: 'long enough note' }]],
    ['missing reason', [{ paymentId: '1', enrollmentId: ENR, note: 'short' }]],
  ])('refuses %s', (_name, raw) => {
    expect(() => parseRequests(raw)).toThrow();
  });

  it('passes a collected charge on the member\'s own customer at a plan price', () => {
    expect(refusalReason({ status: 'Settled', amountCents: 19900, customerId: '43728431' }, member)).toBeNull();
  });

  it.each([
    ['not collected', { status: 'Reversed', amountCents: 19900, customerId: '43728431' }, /not collected/],
    ['someone else\'s customer', { status: 'Settled', amountCents: 19900, customerId: '99' }, /customer/],
    ['no customer', { status: 'Settled', amountCents: 19900, customerId: null }, /customer/],
    ['not a plan price', { status: 'Settled', amountCents: 25000, customerId: '43728431' }, /not one of/],
  ])('refuses a charge that is %s', (_name, payment, reason) => {
    expect(refusalReason(payment, member)).toMatch(reason);
  });
});
