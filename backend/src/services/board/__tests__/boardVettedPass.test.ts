import { passVettedBid, type PassDeps } from '../boardVettedPass';
import { forgetVetted, resetVettedCache } from '../boardVettedBids';
import type { QueueVettedItem } from '../boardVettedBids';

const bid: QueueVettedItem = {
  id: 'abc-123', title: 'ERP Support', agency: 'METRO', closeDate: '2026-12-09', daysLeft: 7, priority: false, fitScore: 63,
  estimatedValue: null, valueBasis: null, category: null, coveragePct: 63, reason: null, quote: null,
  openUrl: 'https://enterprise.colaberry.ai/x', sourceUrl: null,
};

function deps(over: Partial<PassDeps> = {}) {
  const dismiss = jest.fn(async () => ({}));
  const forget = jest.fn();
  const d: PassDeps = {
    find: async (id) => (id === bid.id ? bid : null),
    container: async () => ({ tenantId: 't1', organizationId: 'o1' }),
    dismiss, forget, ...over,
  };
  return { d, dismiss, forget };
}

let logSpy: jest.SpyInstance;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => logSpy.mockRestore());

describe('passVettedBid', () => {
  it('writes the team-wide dismissal with who passed and why, then drops the bid from the cached list', async () => {
    const { d, dismiss, forget } = deps();
    expect(await passVettedBid('abc-123', 'ali@colaberry.com', '  Not our space ', d)).toBe('passed');
    expect(dismiss).toHaveBeenCalledWith({ tenantId: 't1', organizationId: 'o1', opportunityKey: 'abc-123', title: 'ERP Support', agency: 'METRO',
      reason: 'Passed on the Tab Board: Not our space', dismissedBy: 'ali@colaberry.com' });
    expect(forget).toHaveBeenCalledWith('abc-123');
  });

  it('no reason: a plain note; an over-long reason is cut at 500', async () => {
    const { d, dismiss } = deps();
    await passVettedBid('abc-123', 'kes@colaberry.com', null, d);
    expect((dismiss.mock.calls[0] as unknown as [{ reason: string }])[0].reason).toBe('Passed on the Tab Board');
    await passVettedBid('abc-123', 'kes@colaberry.com', 'x'.repeat(900), d);
    expect((dismiss.mock.calls[1] as unknown as [{ reason: string }])[0].reason.length).toBe('Passed on the Tab Board: '.length + 500);
  });

  it('not on the vetted list (already passed, approved, made up): nothing written', async () => {
    const { d, dismiss, forget } = deps();
    expect(await passVettedBid('nope', 'ali@colaberry.com', null, d)).toBe('not_found');
    expect(dismiss).not.toHaveBeenCalled(); expect(forget).not.toHaveBeenCalled();
  });

  it('no gov workspace: unconfigured, nothing written', async () => {
    const { d, dismiss } = deps({ container: async () => null });
    expect(await passVettedBid('abc-123', 'ali@colaberry.com', null, d)).toBe('unconfigured');
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('a failed write throws and the bid stays on the list', async () => {
    const { d, forget } = deps({ dismiss: async () => { throw new Error('db down'); } });
    await expect(passVettedBid('abc-123', 'ali@colaberry.com', null, d)).rejects.toThrow('db down');
    expect(forget).not.toHaveBeenCalled();
  });

  it('twice in a row: the second finds nothing to pass (same end state, one write)', async () => {
    let listed = true;
    const { d, dismiss } = deps({ find: async () => (listed ? bid : null), forget: () => { listed = false; } });
    expect(await passVettedBid('abc-123', 'ali@colaberry.com', null, d)).toBe('passed');
    expect(await passVettedBid('abc-123', 'ali@colaberry.com', null, d)).toBe('not_found');
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('forgetVetted with no cache is a no-op', () => {
    resetVettedCache();
    expect(() => forgetVetted('abc-123')).not.toThrow();
  });
});
