/**
 * 2026-12-22 hardening: one research run per intake across processes (Kahn was researched three times when a
 * script raced the server's sweep), and a state that says "gave up" instead of "running" forever.
 */
const mockUpdate = jest.fn();
jest.mock('../../../models/EnterpriseIntake', () => ({ __esModule: true, default: { update: (...a: unknown[]) => mockUpdate(...a) } }));

/* eslint-disable import/first */
import { Op } from 'sequelize';
import { CLAIM_STALE_MS, MAX_RESEARCH_ATTEMPTS, claimResearch, claimResearched, releaseResearch, researchRunning, researchStateOf } from '../researchClaim';
/* eslint-enable import/first */

const NOW = new Date('2026-12-22T20:00:00Z');
beforeEach(() => jest.clearAllMocks());

describe('claimResearch', () => {
  it('is one conditional UPDATE: not researched, interviewed, under the cap, and no fresh claim', async () => {
    mockUpdate.mockResolvedValue([1]);
    expect(await claimResearch('i-1', 3, NOW)).toBe(true);
    const [set, { where }] = mockUpdate.mock.calls[0];
    expect(set.research_claimed_at).toBe(NOW);
    expect(String(set.research_attempts.val)).toBe('research_attempts + 1');
    expect(where).toMatchObject({ id: 'i-1', researched_at: null, understanding_id: { [Op.ne]: null }, research_attempts: { [Op.lt]: 3 } });
    expect(where[Op.or]).toEqual([{ research_claimed_at: null }, { research_claimed_at: { [Op.lt]: new Date(NOW.getTime() - CLAIM_STALE_MS) } }]);
  });

  it('loses when another caller holds it: two at once, only one wins (concurrency)', async () => {
    mockUpdate.mockResolvedValueOnce([1]).mockResolvedValueOnce([0]);
    const [a, b] = await Promise.all([claimResearch('i-1', 3, NOW), claimResearch('i-1', 3, NOW)]);
    expect([a, b].sort()).toEqual([false, true]);
  });

  it('a database error reaches the caller instead of being swallowed (failure path)', async () => {
    mockUpdate.mockRejectedValue(new Error('connection reset'));
    await expect(claimResearch('i-1', 3, NOW)).rejects.toThrow('connection reset');
  });
});

describe('claimResearched and releaseResearch', () => {
  it('a follow-up claim needs finished research and never touches the attempt count', async () => {
    mockUpdate.mockResolvedValue([1]);
    expect(await claimResearched('i-1', NOW)).toBe(true);
    const [set, { where }] = mockUpdate.mock.calls[0];
    expect(set).toEqual({ research_claimed_at: NOW });
    expect(where).toMatchObject({ id: 'i-1', researched_at: { [Op.ne]: null } });
  });

  it('release clears the claim (running it twice is harmless)', async () => {
    mockUpdate.mockResolvedValue([1]);
    await releaseResearch('i-1');
    await releaseResearch('i-1');
    expect(mockUpdate).toHaveBeenCalledWith({ research_claimed_at: null }, { where: { id: 'i-1' } });
  });
});

describe('research state', () => {
  const base = { understanding_id: 'u', researched_at: null, research_attempts: 0, research_claimed_at: null };
  it('walks waiting, running, done, and gave up', () => {
    expect(researchStateOf({ ...base, understanding_id: null }, 3, NOW)).toBe('not_interviewed');
    expect(researchStateOf(base, 3, NOW)).toBe('waiting');
    expect(researchStateOf({ ...base, research_claimed_at: new Date(NOW.getTime() - 60_000) }, 3, NOW)).toBe('running');
    expect(researchStateOf({ ...base, research_attempts: 3 }, 3, NOW)).toBe('gave_up');
    expect(researchStateOf({ ...base, researched_at: NOW, research_attempts: 3 }, 3, NOW)).toBe('done');
  });

  it('a stale claim (a crashed run) is not "running" (boundary: exactly at the stale mark)', () => {
    expect(researchRunning({ research_claimed_at: new Date(NOW.getTime() - CLAIM_STALE_MS + 1) }, NOW)).toBe(true);
    expect(researchRunning({ research_claimed_at: new Date(NOW.getTime() - CLAIM_STALE_MS) }, NOW)).toBe(false);
    expect(researchRunning({ research_claimed_at: null }, NOW)).toBe(false);
  });

  it('the attempt cap is the one the research step uses', () => {
    expect(MAX_RESEARCH_ATTEMPTS).toBe(3);
  });
});
