/** MK1.5 scoring service: writes the score, moves new -> scored|rejected as the system, leaves person-touched jobs alone. */
const repo = { listOpportunities: jest.fn(), getOpportunity: jest.fn(), saveScore: jest.fn(), transitionOpportunity: jest.fn() };
jest.mock('../opportunityRepo', () => ({
  listOpportunities: (...a: unknown[]) => repo.listOpportunities(...a), getOpportunity: (...a: unknown[]) => repo.getOpportunity(...a),
  saveScore: (...a: unknown[]) => repo.saveScore(...a), transitionOpportunity: (...a: unknown[]) => repo.transitionOpportunity(...a),
}));

import { scoreOpportunities, type ScoringDeps } from '../scoringService';

const NOW = new Date('2026-12-06T12:00:00Z');
const op = (over: Record<string, unknown>) => ({
  id: 'o1', title: 'AI intake agent', description: null, skills: [], budgetType: 'fixed', budgetMin: 8000, budgetMax: 8000,
  client: null, proposalsCount: null, postedAt: null, status: 'new', ...over,
});
const deps = (over: Partial<ScoringDeps> = {}): ScoringDeps => ({
  listActiveServices: jest.fn(async () => [{ id: 's1', name: 'Agents', keywords: ['agent', 'intake'] }]),
  confirmedProof: jest.fn(async () => ({})), now: () => NOW, ...over,
});

beforeEach(() => { for (const f of Object.values(repo)) f.mockReset(); repo.saveScore.mockResolvedValue(undefined); repo.transitionOpportunity.mockResolvedValue({}); });

describe('scoreOpportunities', () => {
  it('scores every new opportunity, writes the score, and moves it to scored as the scorer system actor', async () => {
    repo.listOpportunities.mockResolvedValue([op({})]);
    const run = await scoreOpportunities({ tenantId: 't1' }, deps());
    expect(repo.listOpportunities).toHaveBeenCalledWith({ statuses: ['new'], limit: 500 });
    expect(repo.saveScore).toHaveBeenCalledWith('o1', expect.objectContaining({ band: expect.any(String), matchedServiceIds: ['s1'] }));
    expect(repo.transitionOpportunity).toHaveBeenCalledWith('o1', 'scored', { kind: 'system', name: 'scorer' }, expect.stringMatching(/^score \d+/));
    expect(run).toEqual({ scored: 1, rejected: 0, skipped: 0, failed: [] });
  });

  it('a $999 fixed job is rejected', async () => {
    repo.listOpportunities.mockResolvedValue([op({ budgetMin: 999, budgetMax: 999 })]);
    const run = await scoreOpportunities({ tenantId: 't1' }, deps());
    expect(repo.transitionOpportunity).toHaveBeenCalledWith('o1', 'rejected', expect.anything(), expect.any(String));
    expect(run.rejected).toBe(1);
  });

  it('rescoring an already scored job by id refreshes the numbers but does not move its status (idempotent)', async () => {
    repo.getOpportunity.mockResolvedValue(op({ status: 'scored' }));
    const d = deps();
    const r1 = await scoreOpportunities({ tenantId: 't1', id: 'o1' }, d);
    const r2 = await scoreOpportunities({ tenantId: 't1', id: 'o1' }, d);
    expect(repo.transitionOpportunity).not.toHaveBeenCalled();
    expect(repo.saveScore.mock.calls[0][1]).toEqual(repo.saveScore.mock.calls[1][1]);
    expect(r1).toEqual(r2);
  });

  it.each(['opened', 'drafting', 'submitted', 'won'])('never touches a job a person has acted on (%s)', async (status) => {
    repo.getOpportunity.mockResolvedValue(op({ status }));
    const run = await scoreOpportunities({ tenantId: 't1', id: 'o1' }, deps());
    expect(repo.saveScore).not.toHaveBeenCalled();
    expect(run.skipped).toBe(1);
  });

  it('MK1.4: a job whose text was deleted is never rescored from its placeholder (score kept, nothing written)', async () => {
    repo.getOpportunity.mockResolvedValue(op({ status: 'scored', contentExpired: true, title: 'Upwork job ~01', budgetMin: null, budgetMax: null }));
    const run = await scoreOpportunities({ tenantId: 't1', id: 'o1' }, deps());
    expect(repo.saveScore).not.toHaveBeenCalled();
    expect(repo.transitionOpportunity).not.toHaveBeenCalled();
    expect(run).toEqual({ scored: 0, rejected: 0, skipped: 1, failed: [] });
  });

  it('an unknown id scores nothing', async () => {
    repo.getOpportunity.mockResolvedValue(null);
    await expect(scoreOpportunities({ tenantId: 't1', id: 'nope' }, deps())).resolves.toEqual({ scored: 0, rejected: 0, skipped: 0, failed: [] });
  });

  it('one failing opportunity is recorded with its error class and the rest continue', async () => {
    repo.listOpportunities.mockResolvedValue([op({ id: 'bad' }), op({ id: 'good' })]);
    repo.saveScore.mockImplementation(async (id: string) => { if (id === 'bad') { const e = new Error('x'); e.name = 'DatabaseError'; throw e; } });
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const run = await scoreOpportunities({ tenantId: 't1' }, deps());
    expect(run).toMatchObject({ scored: 1, failed: [{ id: 'bad', errorClass: 'DatabaseError' }] });
    expect(err.mock.calls[0][0]).toContain('marketplace_score_failed');
    err.mockRestore();
  });

  it('passes the catalog ids to the proof lookup, and a catalog read failure writes nothing', async () => {
    const d = deps();
    repo.listOpportunities.mockResolvedValue([]);
    await scoreOpportunities({ tenantId: 't1' }, d);
    expect(d.confirmedProof).toHaveBeenCalledWith(['s1']);
    await expect(scoreOpportunities({ tenantId: 't1' }, deps({ listActiveServices: async () => { throw new Error('db down'); } }))).rejects.toThrow('db down');
    expect(repo.saveScore).not.toHaveBeenCalled();
  });
});
