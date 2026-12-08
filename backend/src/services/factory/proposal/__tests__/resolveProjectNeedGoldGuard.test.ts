/**
 * GV2.3: the approval:gold need (the package Go) cannot be answered Go before Sharath's facts review, nor by anyone but Ali.
 * A No-go is never held back. collectProjectNeeds, the DB and the approval chain guard are mocked.
 */
const collectProjectNeeds = jest.fn();
const queryMock = jest.fn();
const goldGateGuard = jest.fn();
jest.mock('../collectProjectNeeds', () => ({ collectProjectNeeds: (...a: any[]) => collectProjectNeeds(...a) }));
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: any[]) => queryMock(...a) } }));
jest.mock('../../govApprovalsService', () => ({ goldGateGuard: (...a: any[]) => goldGateGuard(...a) }));

import { resolveProjectNeed } from '../resolveProjectNeed';
import type { HumanNeed } from '../proposalReviewTypes';

const gold: HumanNeed = { key: 'approval:gold', kind: 'approval', ask: 'Go?', why: 'w', format: 'Go / No-go', blocking: 'score', usedIn: [{ docKey: 'technical' }] };
const ALI = { email: 'ali@colaberry.com', canApprove: true };

let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  collectProjectNeeds.mockResolvedValue([gold]);
  queryMock.mockResolvedValue([[], 1]);
  goldGateGuard.mockResolvedValue(null);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => errSpy.mockRestore());

it('409 before the facts review: nothing is written', async () => {
  goldGateGuard.mockResolvedValueOnce({ status: 409, body: { error: 'waits', error_class: 'FactsReviewMissing' } });
  const r = await resolveProjectNeed('dp-1', 'approval:gold', { approve: true }, ALI);
  expect(r).toEqual({ status: 409, body: { error: 'waits', error_class: 'FactsReviewMissing' } });
  expect(goldGateGuard).toHaveBeenCalledWith('dp-1', 'ali@colaberry.com');
  expect(queryMock).not.toHaveBeenCalled();
});

it('after the facts review Ali\'s Go is recorded', async () => {
  expect((await resolveProjectNeed('dp-1', 'approval:gold', { approve: true }, ALI)).status).toBe(200);
  expect(queryMock).toHaveBeenCalled();
});

it('a No-go and any other need never consult the chain', async () => {
  expect((await resolveProjectNeed('dp-1', 'approval:gold', { approve: false, note: 'fix pricing' }, ALI)).status).toBe(200);
  collectProjectNeeds.mockResolvedValue([{ ...gold, key: 'fact:x', kind: 'fact' }]);
  await resolveProjectNeed('dp-1', 'fact:x', { value: 'v' }, ALI);
  expect(goldGateGuard).not.toHaveBeenCalled();
});

it('the chain unreadable: 500 (logged with its class), never a Go', async () => {
  goldGateGuard.mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
  const r = await resolveProjectNeed('dp-1', 'approval:gold', { approve: true }, ALI);
  expect(r.status).toBe(500); expect(r.body.error_class).toBe('ApprovalChainUnavailable');
  expect(errSpy.mock.calls.some((c) => /gov_gold_guard_failed.*SequelizeConnectionError/.test(String(c[0])))).toBe(true);
  expect(queryMock).not.toHaveBeenCalled();
});
