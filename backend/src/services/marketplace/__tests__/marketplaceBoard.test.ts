const mockList = jest.fn(), mockGet = jest.fn(), mockTransition = jest.fn(), mockIntake = jest.fn(), mockQuery = jest.fn();
jest.mock('../opportunityRepo', () => ({
  listOpportunities: (...a: unknown[]) => mockList(...a), getOpportunity: (...a: unknown[]) => mockGet(...a),
  transitionOpportunity: (...a: unknown[]) => mockTransition(...a),
}));
jest.mock('../pasteIntake', () => ({ intakePaste: (...a: unknown[]) => mockIntake(...a) }));
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

import { listQueries, pasteAndScore, setStatus, toCard, toDetail, workList, PULL_DISABLED, type PasteDeps } from '../marketplaceBoard';

const T = new Date('2026-12-06T12:00:00.000Z');
const op = (o: Record<string, unknown> = {}) => ({
  id: 'op1', source: 'upwork', sourceJobId: '~01', url: null, title: 'Fake', description: 'd', budgetType: 'fixed', budgetMin: 6000, budgetMax: 6000,
  client: null, skills: ['llm'], proposalsCount: 3, postedAt: null, status: 'new', score: null, band: null, scoreBreakdown: null,
  matchedServiceIds: [], matchedCaseStudyIds: [], bcListId: null, bcListUrl: null, pulledBy: 'ali@colaberry.com', createdAt: T, updatedAt: T,
  contentFetchedAt: T, contentPurgedAt: null, contentExpired: false, ...o,
});
const deps = (o: Partial<PasteDeps> = {}): PasteDeps => ({ catalogTenantId: jest.fn().mockResolvedValue('t1'), score: jest.fn().mockResolvedValue(true), ...o });

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('cards and detail', () => {
  it('dates become ISO strings; the card leaves out the job text', () => {
    const c = toCard(op({ postedAt: T }) as never);
    expect(c).toMatchObject({ createdAt: T.toISOString(), postedAt: T.toISOString() });
    expect(c).not.toHaveProperty('description');
    expect(toDetail(op() as never)).toMatchObject({ description: 'd', updatedAt: T.toISOString(), scoreBreakdown: null });
  });
  it('workList asks for go + look, or every band', async () => {
    mockList.mockResolvedValue([op()]);
    await workList(false); expect(mockList).toHaveBeenLastCalledWith({ bands: ['go', 'look'] });
    await workList(true); expect(mockList).toHaveBeenLastCalledWith({});
  });
  it('queries map NUMERIC strings and null keywords', async () => {
    mockQuery.mockResolvedValue([[{ id: 'q', name: 'RAG', keywords: null, category: null, min_budget: '5000.00' }]]);
    expect(await listQueries()).toEqual([{ id: 'q', name: 'RAG', keywords: [], category: null, minBudget: 5000 }]);
  });
  it('pull is disabled and points to Paste', () => {
    expect(PULL_DISABLED).toMatchObject({ disabled: true });
    expect(PULL_DISABLED.message).toMatch(/Paste/);
  });
});

describe('pasteAndScore', () => {
  it('stores, scores that one row in the catalog tenant, and returns the fresh row', async () => {
    mockIntake.mockResolvedValue({ opportunity: op(), inserted: true });
    mockGet.mockResolvedValue(op({ status: 'scored', score: 74, band: 'go' }));
    const d = deps();
    const r = await pasteAndScore({ text: 'x' }, 'ali@colaberry.com', d);
    expect(mockIntake).toHaveBeenCalledWith({ text: 'x' }, 'ali@colaberry.com');
    expect(d.score).toHaveBeenCalledWith('t1', 'op1');
    expect(r).toMatchObject({ inserted: true, scored: true, scoreNote: null, opportunity: { score: 74, band: 'go' } });
  });
  it('no catalog configured: stored, not scored, says why', async () => {
    mockIntake.mockResolvedValue({ opportunity: op(), inserted: true }); mockGet.mockResolvedValue(op());
    const d = deps({ catalogTenantId: jest.fn().mockResolvedValue(null) });
    const r = await pasteAndScore({ text: 'x' }, 'a@b.co', d);
    expect(d.score).not.toHaveBeenCalled();
    expect(r).toMatchObject({ scored: false, scoreNote: expect.stringMatching(/not configured/) });
  });
  it('the scorer skipped it (already acted on, or text expired): scored false, and the note says so', async () => {
    mockIntake.mockResolvedValue({ opportunity: op({ status: 'submitted' }), inserted: false }); mockGet.mockResolvedValue(op({ status: 'submitted' }));
    const r = await pasteAndScore({ text: 'x' }, 'a@b.co', deps({ score: jest.fn().mockResolvedValue(false) }));
    expect(r).toMatchObject({ scored: false, scoreNote: expect.stringMatching(/not rescored/) });
  });
  it('scoring fails: the paste still stands, the failure is logged with its class', async () => {
    mockIntake.mockResolvedValue({ opportunity: op(), inserted: false }); mockGet.mockResolvedValue(op());
    const r = await pasteAndScore({ text: 'x' }, 'a@b.co', deps({ score: jest.fn().mockRejectedValue(Object.assign(new Error('boom'), { name: 'TimeoutError' })) }));
    expect(r).toMatchObject({ inserted: false, scored: false, scoreNote: expect.stringMatching(/Paste it again/) });
    expect(String(errSpy.mock.calls[0][0])).toContain('"error_class":"TimeoutError"');
  });
  it('an intake error propagates (the route turns it into 400) and nothing is scored', async () => {
    mockIntake.mockRejectedValue(Object.assign(new Error('bad'), { name: 'PasteParseError' }));
    const d = deps();
    await expect(pasteAndScore({ text: '' }, 'a@b.co', d)).rejects.toThrow('bad');
    expect(d.score).not.toHaveBeenCalled();
  });
});

describe('setStatus', () => {
  it('moves as the person, never as the system', async () => {
    mockTransition.mockResolvedValue({ from: 'scored', to: 'submitted', same: false });
    await setStatus('op1', 'submitted', 'ali@colaberry.com', undefined);
    expect(mockTransition).toHaveBeenCalledWith('op1', 'submitted', { kind: 'person', email: 'ali@colaberry.com' }, null);
  });
});
