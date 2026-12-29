/** The runner: input validation, and that output carries the label only, never an email. */
jest.mock('../../config/database', () => ({ sequelize: { authenticate: jest.fn(), close: jest.fn() } }));
jest.mock('../../models/Enrollment', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/Subscription', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../config/env', () => ({ env: { paysimpleApiUser: '' } }));

import { parsePeople, checkPeople, formatResults } from '../checkRegisteredUnpaid';

describe('parsePeople', () => {
  it('accepts a list of labels and emails', () => {
    expect(parsePeople('[{"label":"Person 1","email":" a@b.co "}]')).toEqual([{ label: 'Person 1', email: 'a@b.co' }]);
  });
  it.each([
    ['not json', /not JSON/],
    ['[]', /non-empty/],
    ['{"label":"Person 1"}', /non-empty list/],
    ['[{"label":"","email":"a@b.co"}]', /label is missing/],
    ['[{"label":"a@b.co","email":"a@b.co"}]', /must not be an email/],
    ['[{"label":"Person 1","email":"nope"}]', /malformed/],
    ['[{"label":"P","email":"a@b.co"},{"label":"P","email":"c@d.co"}]', /used twice/],
  ])('rejects %s', (raw, msg) => expect(() => parsePeople(raw)).toThrow(msg));
  it('caps a run at 50 people', () => {
    const many = JSON.stringify(Array.from({ length: 51 }, (_, i) => ({ label: `P${i}`, email: `p${i}@b.co` })));
    expect(() => parsePeople(many)).toThrow(/At most 50/);
  });
  it('never echoes an email in an error', () => {
    try { parsePeople('[{"label":"Person 1","email":"secret@x"}]'); } catch (e) { expect((e as Error).message).not.toMatch(/secret/); }
  });
});

describe('checkPeople and formatResults', () => {
  it('answers each person in order and prints only labels, with totals', async () => {
    const deps = {
      findEnrollments: jest.fn(async (email: string) => email === 'free@b.co'
        ? [{ status: 'active', enrollment_type: 'explorer', tier: 'guest', comp_seat: false, paid_plan: false, payment_status: 'pending', registered_at: '2026-12-02T00:00:00Z', paysimple_customer_id: null }]
        : []),
      paysimpleGet: null,
    };
    const results = await checkPeople([{ label: 'Person 1', email: 'free@b.co' }, { label: 'Person 2', email: 'nobody@b.co' }], deps);
    expect(results.map((r) => [r.person, r.label])).toEqual([['Person 1', 'Yes, $0 account'], ['Person 2', 'No']]);
    const text = formatResults(results);
    expect(text).not.toMatch(/@/);
    expect(text).toMatch(/Person 1: Yes, \$0 account/);
    expect(text).toMatch(/! mismatch: app\.colaberry shows payment pending, but this account has no charge\./);
    expect(text).toMatch(/Totals: Yes, \$0 account 1, Yes, enrolled and payment pending 0, No 1, Can't tell 0\. People with a mismatch: 1 of 2\./);
  });
});
