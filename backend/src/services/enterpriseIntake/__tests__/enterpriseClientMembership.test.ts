/** W47: does a login belong to an Enterprise Client's company (owner or member of an org with an intake)? */
const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

import { belongsToEnterpriseClient } from '../enterpriseClientMembership';

beforeEach(() => {
  mockQuery.mockReset();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('belongsToEnterpriseClient', () => {
  it('true when the login owns or manages an org with a linked intake', async () => {
    mockQuery.mockResolvedValue([{ hit: 1 }]);
    expect(await belongsToEnterpriseClient('enr-1')).toBe(true);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toContain('FROM enterprise_intakes');
    expect(sql).toContain('owner_enrollment_id = :e');
    expect(sql).toContain('m.enrollment_id = :e');
    expect(opts.replacements).toEqual({ e: 'enr-1' });
  });

  it('false for anyone else', async () => {
    mockQuery.mockResolvedValue([]);
    expect(await belongsToEnterpriseClient('enr-2')).toBe(false);
  });

  it('a failed lookup answers false (today\'s behaviour) and logs its class', async () => {
    mockQuery.mockRejectedValue(Object.assign(new Error('db'), { name: 'ConnectionError' }));
    expect(await belongsToEnterpriseClient('enr-3')).toBe(false);
    expect(String((console.warn as jest.Mock).mock.calls[0][0])).toContain('ConnectionError');
  });
});
