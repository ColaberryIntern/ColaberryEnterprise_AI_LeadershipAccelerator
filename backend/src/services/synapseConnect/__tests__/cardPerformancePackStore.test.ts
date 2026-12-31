const query = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...args: unknown[]) => query(...args) } }));

import { COMMISSIONS_SQL, PACKS_SQL, PARTNERS_SQL, loadPackFacts, partnerKeys } from '../cardPerformancePackStore';
import { SOURCES_SQL } from '../cardPerformanceStore';

/** SP2.3: the pack and partner reads. The database is mocked; the SQL itself runs in the integration tier. */
const T = {} as never;
const P1 = 'a1a1a1a1-0000-4000-8000-000000000001';

beforeEach(() => query.mockReset());

describe('loadPackFacts', () => {
  it('with no partner source it reads the packs only (the referral tables are never touched)', async () => {
    query.mockResolvedValueOnce([{ id: 'pk', slug: 'pack-alpha', industry: 'Alpha', status: 'live' }]);
    const facts = await loadPackFacts([{ id: 's1', partner_profile_id: null }], T);
    expect(facts).toEqual({ packs: [{ id: 'pk', slug: 'pack-alpha', industry: 'Alpha', status: 'live' }], partners: [], commissions: [] });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toBe(PACKS_SQL);
    expect(query.mock.calls[0][1]).toMatchObject({ transaction: T });
  });

  it('with partner sources it reads partners and commissions inside the same transaction, amounts as numbers', async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ profile_id: P1, name: 'Partner One' }])
      .mockResolvedValueOnce([{ profile_id: P1, amount_cents: '1500', payment_status: 'pending', source_id: null }]);
    const facts = await loadPackFacts([{ id: 's1', partner_profile_id: P1 }, { id: 's2', partner_profile_id: P1 }, { id: 's3', partner_profile_id: null }], T);
    expect(query.mock.calls.map((c) => c[0])).toEqual([PACKS_SQL, PARTNERS_SQL, COMMISSIONS_SQL]);
    expect(query.mock.calls[1][1].replacements).toEqual({ profileIds: [P1] });
    expect(query.mock.calls[2][1].replacements).toEqual({ profileIds: [P1], sourceIds: ['s1', 's2'] });
    expect(query.mock.calls.every((c) => c[1].transaction === T)).toBe(true);
    expect(facts.commissions[0].amount_cents).toBe(1500);
  });

  it('a database error propagates (the route logs it and answers 500); nothing is swallowed', async () => {
    query.mockRejectedValueOnce(Object.assign(new Error('statement timeout'), { name: 'SequelizeDatabaseError' }));
    await expect(loadPackFacts([], T)).rejects.toThrow('statement timeout');
  });
});

describe('SQL shape', () => {
  it('partnerKeys is null with no partner, de-duplicated otherwise', () => {
    expect(partnerKeys([{ id: 'a', partner_profile_id: null }])).toBeNull();
    expect(partnerKeys([{ id: 'a', partner_profile_id: P1 }, { id: 'b', partner_profile_id: P1 }])).toEqual({ profileIds: [P1], sourceIds: ['a', 'b'] });
  });
  it('reads referral_profile_id without naming the column, so a database without the column still loads', () => {
    expect(SOURCES_SQL).toContain("to_jsonb(f)->>'referral_profile_id'");
    expect(SOURCES_SQL).not.toMatch(/f\.referral_profile_id/);
    expect(SOURCES_SQL).toContain('LEFT JOIN solution_packs p ON p.id = f.solution_pack_id');
  });
  it('every statement is parameterized (no interpolated ids)', () => {
    expect(PARTNERS_SQL).toContain('IN (:profileIds)');
    expect(COMMISSIONS_SQL).toContain('IN (:profileIds)');
    expect(COMMISSIONS_SQL).toContain('IN (:sourceIds)');
  });
});
