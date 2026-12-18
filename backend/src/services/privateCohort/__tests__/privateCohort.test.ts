/** Who may see whom, and what a check-in creates. The database is mocked; the SQL lock and the send ledger are not exercised here. */
import { Op } from 'sequelize';

const mockCohortFindAll = jest.fn();
const mockCohortFindByPk = jest.fn();
const mockEnrollFindAll = jest.fn();
const mockEnrollCreate = jest.fn();
const mockEnrollCount = jest.fn();
jest.mock('../../../models', () => ({
  Cohort: { findAll: (...a: unknown[]) => mockCohortFindAll(...a), findByPk: (...a: unknown[]) => mockCohortFindByPk(...a) },
  Enrollment: { findAll: (...a: unknown[]) => mockEnrollFindAll(...a), create: (...a: unknown[]) => mockEnrollCreate(...a), count: (...a: unknown[]) => mockEnrollCount(...a) },
  CommunityMember: {},
}));
jest.mock('../../../config/database', () => ({
  sequelize: { transaction: (fn: (t: unknown) => unknown) => fn({}), query: jest.fn().mockResolvedValue([]) },
}));
const mockRecount = jest.fn();
jest.mock('../../cohortSeatCounter', () => ({ recountCohortSeats: (...a: unknown[]) => mockRecount(...a) }));
const mockSend = jest.fn();
jest.mock('../checkinAccountEmail', () => ({ sendCheckinAccountEmail: (...a: unknown[]) => mockSend(...a) }));

import { isPrivateCohort, peerCondition } from '../privateCohort';
import { ensureCheckinAccount, provisionOnCheckin, readCheckinAccountSettings } from '../checkinAccounts';
import { pickJoinSession } from '../joinLink';

const COHORT = { id: 'c-private', max_seats: 3 };
const SETTINGS = { enabled: true as const, company: 'Example Co' };
const member = (over: Record<string, unknown> = {}) => ({
  id: 'e-1', cohort_id: 'c-private', status: 'active', portal_enabled: true, payment_status: 'paid', update: jest.fn(), ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockEnrollCreate.mockImplementation(async (v: Record<string, unknown>) => ({ id: 'e-new', ...v }));
  mockEnrollCount.mockResolvedValue(0);
  mockEnrollFindAll.mockResolvedValue([]);
});
afterEach(() => jest.restoreAllMocks());

describe('who sees whom', () => {
  it('only the private type is private', () => {
    expect(isPrivateCohort({ cohort_type: 'private_client' })).toBe(true);
    for (const t of ['accelerator', 'business', 'sponsor', null]) expect(isPrivateCohort({ cohort_type: t })).toBe(false);
    expect(isPrivateCohort(null)).toBe(false);
  });
  it('a private member sees their own cohort only', async () => {
    mockCohortFindAll.mockResolvedValue([{ id: 'c-private' }]);
    mockEnrollFindAll.mockResolvedValue([{ id: 'e-1' }, { id: 'e-2' }]);
    expect(await peerCondition('c-private')).toEqual({ [Op.in]: ['e-1', 'e-2'] });
  });
  it('everybody else, with a cohort or without, never sees a private member', async () => {
    mockCohortFindAll.mockResolvedValue([{ id: 'c-private' }]);
    mockEnrollFindAll.mockResolvedValue([{ id: 'e-1' }]);
    expect(await peerCondition('c-public')).toEqual({ [Op.notIn]: ['e-1'] });
    expect(await peerCondition(null)).toEqual({ [Op.notIn]: ['e-1'] });
  });
  it('changes nothing when there is no private cohort', async () => {
    mockCohortFindAll.mockResolvedValue([]);
    expect(await peerCondition('c-public')).toBeNull();
  });
  it('lets a database error through instead of showing the wide list', async () => {
    mockCohortFindAll.mockRejectedValue(new Error('down'));
    await expect(peerCondition('c-public')).rejects.toThrow('down');
  });
});

describe('opting in', () => {
  it('needs enabled and a company', () => {
    expect(readCheckinAccountSettings({ checkin_accounts: SETTINGS })).toEqual(SETTINGS);
    for (const bad of [null, {}, { checkin_accounts: { enabled: false, company: 'X' } }, { checkin_accounts: { enabled: true } }, { checkin_accounts: { enabled: 'true', company: 'X' } }]) {
      expect(readCheckinAccountSettings(bad)).toBeNull();
    }
  });
});

describe('ensureCheckinAccount', () => {
  it('makes one full-access account that records no money', async () => {
    const r = await ensureCheckinAccount(COHORT, SETTINGS, ' Ana Ruiz ', ' Ana@X.com ');
    expect(r).toEqual({ outcome: 'created', enrollmentId: 'e-new' });
    expect(mockEnrollCreate.mock.calls[0][0]).toMatchObject({
      full_name: 'Ana Ruiz', email: 'ana@x.com', company: 'Example Co', cohort_id: 'c-private', payment_status: 'paid',
      amount_paid: 0, status: 'active', tier: 'member', enrollment_type: 'standard', portal_enabled: true,
    });
    expect(mockRecount).toHaveBeenCalledWith(['c-private']);
  });
  it('checking in again returns the same account', async () => {
    mockEnrollFindAll.mockResolvedValue([member()]);
    expect(await ensureCheckinAccount(COHORT, SETTINGS, 'Ana', 'ana@x.com')).toEqual({ outcome: 'member', enrollmentId: 'e-1' });
    expect(mockEnrollCreate).not.toHaveBeenCalled();
  });
  it('does not bring back a withdrawn member', async () => {
    mockEnrollFindAll.mockResolvedValue([member({ status: 'withdrawn' })]);
    expect(await ensureCheckinAccount(COHORT, SETTINGS, 'Ana', 'ana@x.com')).toEqual({ outcome: 'inactive', enrollmentId: null });
    expect(mockEnrollCreate).not.toHaveBeenCalled();
  });
  it('keeps a paid student or a staff member on the account they have', async () => {
    mockEnrollFindAll.mockResolvedValue([member({ id: 'e-paid', cohort_id: 'c-other' })]);
    expect((await ensureCheckinAccount(COHORT, SETTINGS, 'A', 'a@x.com'))).toEqual({ outcome: 'elsewhere', enrollmentId: 'e-paid' });
    mockEnrollFindAll.mockResolvedValue([member({ id: 'e-staff', cohort_id: 'c-other', payment_status: 'pending', communityMember: { mgmt_role: 'admin' } })]);
    expect((await ensureCheckinAccount(COHORT, SETTINGS, 'A', 'a@x.com')).enrollmentId).toBe('e-staff');
    expect(mockEnrollCreate).not.toHaveBeenCalled();
  });
  it('gives an unpaid prospect a full account here', async () => {
    mockEnrollFindAll.mockResolvedValue([member({ id: 'e-x', cohort_id: 'c-explorer', payment_status: 'pending' })]);
    expect((await ensureCheckinAccount(COHORT, SETTINGS, 'A', 'a@x.com')).outcome).toBe('created');
  });
  it('stops at the seat limit, and a cohort with no limit set makes none', async () => {
    mockEnrollCount.mockResolvedValue(3);
    expect(await ensureCheckinAccount(COHORT, SETTINGS, 'A', 'a@x.com')).toEqual({ outcome: 'full', enrollmentId: null });
    mockEnrollCount.mockResolvedValue(0);
    expect((await ensureCheckinAccount({ id: 'c-private' }, SETTINGS, 'A', 'a@x.com')).outcome).toBe('full');
    expect(mockEnrollCreate).not.toHaveBeenCalled();
  });
});

describe('provisionOnCheckin', () => {
  const S = { id: 's-1', title: 'Class 1', cohortId: 'c-private' };
  it('does nothing for a cohort that has not opted in', async () => {
    mockCohortFindByPk.mockResolvedValue({ ...COHORT, settings_json: { schedule: {} } });
    expect(await provisionOnCheckin(S, 'Ana', 'ana@x.com')).toBe(false);
    expect(mockEnrollFindAll).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });
  it('makes the account and asks for the email', async () => {
    mockCohortFindByPk.mockResolvedValue({ ...COHORT, settings_json: { checkin_accounts: SETTINGS } });
    expect(await provisionOnCheckin(S, 'Ana', 'ana@x.com')).toBe(true);
    expect(mockSend).toHaveBeenCalledWith({ enrollmentId: 'e-new', sessionId: 's-1', sessionTitle: 'Class 1' });
  });
  it('never throws, so a failure cannot keep anyone out of class', async () => {
    mockCohortFindByPk.mockRejectedValue(new Error('down'));
    expect(await provisionOnCheckin(S, 'Ana', 'ana@x.com')).toBe(false);
    expect(mockSend).not.toHaveBeenCalled();
  });
});

describe('pickJoinSession', () => {
  const row = (id: string, d: string, status = 'scheduled') => ({ id, session_date: d, start_time: '13:00', end_time: '14:00', status });
  const rows = [row('one', '2026-12-16'), row('two', '2026-12-17')];
  it('opens the class that is on, then the next one, then the last', () => {
    expect(pickJoinSession(rows, new Date('2026-12-16T18:30:00Z'))).toBe('one');
    expect(pickJoinSession(rows, new Date('2026-12-16T21:00:00Z'))).toBe('two');
    expect(pickJoinSession(rows, new Date('2026-12-20T21:00:00Z'))).toBe('two');
    expect(pickJoinSession([], new Date())).toBeNull();
  });
});
