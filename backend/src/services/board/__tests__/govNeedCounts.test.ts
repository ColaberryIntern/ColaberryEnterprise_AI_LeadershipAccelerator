import { needCountsFrom, sqlNeedRows, withNeedCounts, type NeedRows } from '../govNeedCounts';
import { needsFromRows } from '../../factory/proposal/projectNeedsShape';

/**
 * GP1b (CC-20261205-sch1): open + blocking need counts on every gov card, from ONE batched read, through the same shaping
 * as the card's own needs list.
 */
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
const need = (key: string, blocking: 'fatal' | 'score', kind = 'fact', ask = 'Q ' + key) => ({ kind, key, ask, why: '', usedIn: [{ docKey: 'technical' }], format: 'text', blocking });
const rows = (): NeedRows => ({
  gaps: [
    { pid: A, need: need('fact:staff', 'fatal'), suggestions: [] },
    { pid: A, need: need('fact:logo', 'score'), suggestions: [] },
    { pid: A, need: need('fact:staff', 'score'), suggestions: [] }, // the same key twice: one need, still fatal
    { pid: A, need: need('pricing:rate', 'fatal', 'fact', 'Hourly rate?'), suggestions: [] }, // pricing: an approver only
    { pid: A, need: need('fact:done', 'fatal'), suggestions: [] }, // resolved below
    { pid: B, need: need('fact:seats', 'score'), suggestions: [] },
    { pid: B, need: need('approve:x', 'fatal', 'approval'), suggestions: [] }, // approval: an approver only
  ],
  versions: [],
  resolved: [{ pid: A, need_key: 'fact:done' }],
});
const card = (projectId: string) => ({ projectId, title: 't', assignedToMe: false });

describe('needCountsFrom (pure over the rows)', () => {
  it('counts per project for an approver: deduped, resolved dropped, blocking = fatal; a project with none is 0/0', async () => {
    const m = await needCountsFrom([A, B, C], rows(), { isApprover: true });
    expect(m.get(A)).toEqual({ openNeeds: 3, blockingNeeds: 2 });
    expect(m.get(B)).toEqual({ openNeeds: 2, blockingNeeds: 1 });
    expect(m.get(C)).toEqual({ openNeeds: 0, blockingNeeds: 0 });
  });
  it('a non-approver counts what they would see: no pricing, no approvals', async () => {
    const m = await needCountsFrom([A, B], rows(), { isApprover: false });
    expect(m.get(A)).toEqual({ openNeeds: 2, blockingNeeds: 1 });
    expect(m.get(B)).toEqual({ openNeeds: 1, blockingNeeds: 0 });
  });
  it('agrees with the one-project shaping (needsFromRows) the card list uses', async () => {
    const r = rows();
    const one = needsFromRows(r.gaps.filter((g) => g.pid === A), [], new Set(['fact:done']));
    expect((await needCountsFrom([A], r, { isApprover: true })).get(A)).toEqual({ openNeeds: one.length, blockingNeeds: one.filter((n) => n.blocking === 'fatal').length });
  });
  it('the Gold approval need counts once every document passes (it holds the score, it does not block)', async () => {
    const r: NeedRows = { gaps: [], resolved: [], versions: [{ pid: A, doc_key: 'technical', superseded: false, findings: [], passes: true, gold_status: null }] };
    expect((await needCountsFrom([A], r, { isApprover: true })).get(A)).toEqual({ openNeeds: 1, blockingNeeds: 0 });
  });
});

describe('withNeedCounts', () => {
  it('ONE read for every card, deduped ids; counts on each card; other fields kept', async () => {
    const read = jest.fn(async () => rows());
    const out = await withNeedCounts([card(A), card(B), card(A)], { isApprover: true }, read);
    expect(read).toHaveBeenCalledTimes(1); expect(read).toHaveBeenCalledWith([A, B]);
    expect(out).toEqual([{ ...card(A), openNeeds: 3, blockingNeeds: 2 }, { ...card(B), openNeeds: 2, blockingNeeds: 1 }, { ...card(A), openNeeds: 3, blockingNeeds: 2 }]);
  });
  it('zero needs → 0/0, not unset', async () => {
    const out = await withNeedCounts([card(C)], { isApprover: true }, async () => ({ gaps: [], versions: [], resolved: [] }));
    expect(out).toEqual([{ ...card(C), openNeeds: 0, blockingNeeds: 0 }]);
  });
  it('a failed read: the cards unchanged (no counts) and ONE warn', async () => {
    const warn = jest.fn();
    const out = await withNeedCounts([card(A), card(B)], { isApprover: true }, async () => { throw new Error('db'); }, warn);
    expect(out).toEqual([card(A), card(B)]);
    expect(warn).toHaveBeenCalledTimes(1); expect(warn.mock.calls[0][0]).toBe('gov_need_counts_failed');
  });
  it('an empty list makes no read', async () => {
    const read = jest.fn();
    expect(await withNeedCounts([], { isApprover: true }, read)).toEqual([]); expect(read).not.toHaveBeenCalled();
  });
  it('idempotent: two polls over the same rows give the same counts', async () => {
    const read = async () => rows();
    const first = await withNeedCounts([card(A), card(B)], { isApprover: false }, read);
    const second = await withNeedCounts([card(A), card(B)], { isApprover: false }, read);
    expect(second).toEqual(first);
  });
});

describe('sqlNeedRows', () => {
  it('three statements for all the projects at once, each bounded to the ids', async () => {
    const seen: Array<[string, unknown]> = [];
    jest.resetModules();
    jest.doMock('../../../config/database', () => ({ sequelize: { query: async (sql: string, o: { replacements: unknown }) => { seen.push([sql.replace(/\s+/g, ' '), o.replacements]); return []; } } }));
    const { sqlNeedRows: fresh } = await import('../govNeedCounts');
    expect(await fresh([A, B])).toEqual({ gaps: [], versions: [], resolved: [] });
    expect(seen).toHaveLength(3);
    for (const [sql, rep] of seen) { expect(sql).toContain('delivery_project_id IN (:ids)'); expect(rep).toEqual({ ids: [A, B] }); }
    expect(seen[0][0]).toContain("resolution = 'open'"); expect(seen[2][0]).toContain("resolution <> 'open'");
    jest.dontMock('../../../config/database');
    expect(typeof sqlNeedRows).toBe('function');
  });
});
