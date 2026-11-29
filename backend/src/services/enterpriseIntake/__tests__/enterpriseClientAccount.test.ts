/** W38/W39: every Enterprise Client gets a business account, once, and the sweep fills any gap. */
const mockFindByPk = jest.fn();
const mockFindAll = jest.fn();
const mockUpdate = jest.fn();
const mockRegister = jest.fn();
jest.mock('../../../models/EnterpriseIntake', () => ({
  __esModule: true,
  default: { findByPk: (...a: any[]) => mockFindByPk(...a), findAll: (...a: any[]) => mockFindAll(...a), update: (...a: any[]) => mockUpdate(...a) },
}));
jest.mock('../../orgService', () => ({ registerManager: (...a: any[]) => mockRegister(...a) }));

import { Op } from 'sequelize';
import { ACCOUNT_LOOKBACK_MS, ACCOUNTS_PER_SWEEP, ensureClientAccount, syncClientAccounts } from '../enterpriseClientAccount';

const intake = (over: Record<string, any> = {}): any => ({
  id: 'i-1', full_name: 'Dana Reyes', email: 'dana@acme.test', company: 'Acme Co', phone: '+12145550100', org_id: null, ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  mockUpdate.mockResolvedValue([1]);
  mockRegister.mockResolvedValue({ organization: { id: 'org-1' }, existing_account: false });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('ensureClientAccount', () => {
  it('makes the account as an enterprise customer with a sign-in link, and links it', async () => {
    mockFindByPk.mockResolvedValue(intake());
    expect(await ensureClientAccount('i-1')).toBe('linked');
    expect(mockRegister).toHaveBeenCalledWith({
      name: 'Dana Reyes', email: 'dana@acme.test', company: 'Acme Co', phone: '+12145550100', accountType: 'enterprise_customer', signIn: true,
    });
    const [values, opts] = mockUpdate.mock.calls[0];
    expect(values).toEqual({ org_id: 'org-1' });
    // Written only while empty: two racing runs cannot overwrite each other's link.
    expect(opts.where).toEqual({ id: 'i-1', org_id: { [Op.is]: null } });
  });

  it('an intake already linked is left alone: no second account, no second welcome', async () => {
    mockFindByPk.mockResolvedValue(intake({ org_id: 'org-1' }));
    expect(await ensureClientAccount('i-1')).toBe('already');
    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('running twice ends in the same state', async () => {
    mockFindByPk.mockResolvedValueOnce(intake()).mockResolvedValueOnce(intake({ org_id: 'org-1' }));
    expect(await ensureClientAccount('i-1')).toBe('linked');
    expect(await ensureClientAccount('i-1')).toBe('already');
    expect(mockRegister).toHaveBeenCalledTimes(1);
  });

  it('a race lost at the write reports already, not linked', async () => {
    mockFindByPk.mockResolvedValue(intake());
    mockUpdate.mockResolvedValue([0]);
    expect(await ensureClientAccount('i-1')).toBe('already');
  });

  it('a missing intake is reported, not thrown', async () => {
    mockFindByPk.mockResolvedValue(null);
    expect(await ensureClientAccount('nope')).toBe('missing');
  });

  it('a failure never throws, leaves the intake unlinked, and logs its class', async () => {
    mockFindByPk.mockResolvedValue(intake());
    mockRegister.mockRejectedValue(Object.assign(new Error('db down'), { name: 'ConnectionError' }));
    expect(await ensureClientAccount('i-1')).toBe('failed');
    expect(mockUpdate).not.toHaveBeenCalled();
    const logged = (console.error as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('enterprise_client_account_failed');
    expect(logged).toContain('ConnectionError');
  });
});

describe('syncClientAccounts (the sweep)', () => {
  it('the window is 7 days and a run takes at most 10', () => {
    expect(ACCOUNT_LOOKBACK_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(ACCOUNTS_PER_SWEEP).toBe(10);
  });

  const NOW = new Date('2026-11-29T20:00:00Z');

  it('asks only for unlinked intakes from the last 7 days, capped per run', async () => {
    mockFindAll.mockResolvedValue([]);
    await syncClientAccounts(NOW);
    const q = mockFindAll.mock.calls[0][0];
    expect(q.where.org_id).toEqual({ [Op.is]: null });
    expect(q.where.created_at).toEqual({ [Op.gte]: new Date(NOW.getTime() - ACCOUNT_LOOKBACK_MS) });
    expect(q.limit).toBe(ACCOUNTS_PER_SWEEP);
  });

  it('one failure does not stop the rest, and the counts say what happened', async () => {
    mockFindAll.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    mockFindByPk.mockImplementation(async (id: string) => intake({ id }));
    mockRegister
      .mockResolvedValueOnce({ organization: { id: 'org-a' } })
      .mockRejectedValueOnce(new Error('smtp'))
      .mockResolvedValueOnce({ organization: { id: 'org-c' } });
    expect(await syncClientAccounts(NOW)).toEqual({ linked: 2, failed: 1 });
  });
});
