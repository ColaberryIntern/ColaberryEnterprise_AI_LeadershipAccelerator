const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({
  sequelize: {
    query: (...a: unknown[]) => mockQuery(...a),
    transaction: async (fn: (t: unknown) => Promise<unknown>) => fn({ tx: true }),
  },
}));
jest.mock('../../settingsService', () => ({ getSetting: jest.fn() }));

import {
  AssignmentNotFoundError, availableSimulation, availableSimulations, buildView, getAssignment, isComplete, questionIndexes, setSelfChecks, startAssignment,
} from '../assignments';
import { SIMULATIONS, simulationById } from '../simulations/catalog';

const SIM = simulationById('fde-returns-assistant')!;
const FULL = { sim: SIM, scope: 'full' as const };
const SHORT = { sim: SIM, scope: 'short' as const };
const none = async () => null;
const sqlOf = (i: number) => String(mockQuery.mock.calls[i][0]);
beforeEach(() => { mockQuery.mockReset().mockResolvedValue([[], 0]); });

describe('catalog', () => {
  it('ships one valid simulation, pinned to a commit, within the attempt table limit of 20 questions', () => {
    expect(SIMULATIONS.map((s) => s.id)).toEqual(['fde-returns-assistant']);
    expect(SIM.questions).toHaveLength(10);
    expect(SIM.selfChecks).toHaveLength(5);
    expect(SIM.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(SIM.fictionNote).toMatch(/made up/);
  });
  it('carries a short set of five distinct questions across four stakeholder groups', () => {
    expect(SIM.shortSet).toEqual([0, 2, 4, 7, 8]);
    expect(new Set(SIM.shortSet.map((i) => SIM.questions[i].asker)).size).toBe(4);
  });
});

describe('buildView', () => {
  it('shows "a good answer includes" only for questions already answered', () => {
    const v = buildView(SIM, null, new Set([2]));
    expect(v.questions[2].goodAnswer).toEqual(SIM.questions[2].goodAnswer);
    expect(v.questions.filter((q) => q.goodAnswer !== null)).toHaveLength(1);
    expect(v).toMatchObject({ answered: 1, total: 10, sessionId: null, startedAt: null, completedAt: null });
  });
  it('ignores stored self-check indexes that are out of range or not integers', () => {
    const v = buildView(SIM, { session_id: 's1', self_checks: [0, 4, 9, -1, 'x', 1.5], started_at: '2026-12-30T10:00:00Z', completed_at: null }, new Set());
    expect(v.selfChecks.filter((c) => c.checked).map((c) => c.index)).toEqual([0, 4]);
  });
  it('is complete only with every question answered and every self-check ticked', () => {
    const all = new Set(SIM.questions.map((_, i) => i));
    const row = { session_id: 's1', self_checks: [0, 1, 2, 3, 4], started_at: '2026-12-30T10:00:00Z', completed_at: null };
    expect(isComplete(buildView(SIM, row, all))).toBe(true);
    expect(isComplete(buildView(SIM, { ...row, self_checks: [0, 1, 2, 3] }, all))).toBe(false);
    expect(isComplete(buildView(SIM, row, new Set([0, 1])))).toBe(false);
  });
});

describe('availableSimulations (R2: earned by preparation hours)', () => {
  const NOW = new Date('2026-12-30T16:00:00Z');
  const plan = (hours: number, startsAt = '2027-01-08T15:00:00Z', madeAt = '2026-12-30T15:00:00Z') =>
    ({ kind: 'days', prep_hours: hours, created_at: madeAt, starts_at: startsAt });
  it('offers the short set for 5-9 hours on a plan more than 3 days out', async () => {
    mockQuery.mockResolvedValueOnce([[plan(6)], 1]).mockResolvedValueOnce([[], 0]);
    expect(await availableSimulations('e1', none, NOW)).toEqual([SHORT]);
    expect(sqlOf(0)).toContain("p.status = 'active' AND p.kind = 'days' AND p.prep_hours IS NOT NULL AND i.starts_at > :now");
    expect(mockQuery.mock.calls[0][1].replacements).toEqual({ e: 'e1', now: NOW });
  });
  it('offers every question for 10 hours or more, the widest of several plans', async () => {
    mockQuery.mockResolvedValueOnce([[plan(6), plan(12)], 2]).mockResolvedValueOnce([[], 0]);
    expect(await availableSimulations('e1', none, NOW)).toEqual([FULL]);
  });
  it('offers nothing under 5 hours, or for an interview 3 days out or fewer when the plan was made', async () => {
    mockQuery.mockResolvedValueOnce([[plan(4)], 1]).mockResolvedValueOnce([[], 0]);
    expect(await availableSimulations('e1', none, NOW)).toEqual([]);
    mockQuery.mockResolvedValueOnce([[plan(12, '2027-01-02T15:00:00Z')], 1]).mockResolvedValueOnce([[], 0]);
    expect(await availableSimulations('e1', none, NOW)).toEqual([]);
  });
  it('keeps a started assignment visible even when no plan earns it any more', async () => {
    mockQuery.mockResolvedValueOnce([[], 0]).mockResolvedValueOnce([[{ simulation_id: 'fde-returns-assistant' }], 1]);
    expect(await availableSimulations('e1', none, NOW)).toEqual([FULL]);
  });
  it('offers every question when the enrollment is listed in the setting, with no plan', async () => {
    const read = async () => JSON.stringify({ 'fde-returns-assistant': ['e1'] });
    expect(await availableSimulations('e1', read, NOW)).toEqual([FULL]);
  });
  it('fails closed on a malformed or unreadable setting', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await availableSimulations('e1', async () => '{not json', NOW)).toHaveLength(0);
    expect(await availableSimulations('e1', async () => ({ 'fde-returns-assistant': 'e1' }), NOW)).toHaveLength(0);
    expect(await availableSimulations('e1', async () => { throw new Error('down'); }, NOW)).toHaveLength(0);
    expect(warn.mock.calls.map((c) => JSON.parse(String(c[0])).error_class)).toEqual(['ValidationError', 'ValidationError', 'UpstreamUnavailable']);
    warn.mockRestore();
  });
  it('availableSimulation is NotFound for an unknown id or one the student has not earned', async () => {
    await expect(availableSimulation('e1', 'nope', none)).rejects.toBeInstanceOf(AssignmentNotFoundError);
    await expect(availableSimulation('e1', 'fde-returns-assistant', none)).rejects.toBeInstanceOf(AssignmentNotFoundError);
  });
});

describe('questionIndexes', () => {
  it('uses the set fixed at start, else every question for a row started before R2, else the scope', () => {
    expect(questionIndexes(SIM, 'full', { questions: [0, 2, 4, 7, 8] })).toEqual([0, 2, 4, 7, 8]);
    expect(questionIndexes(SIM, 'short', { questions: null })).toHaveLength(10);
    expect(questionIndexes(SIM, 'short', { questions: [99, -1, 'x'] })).toHaveLength(10);
    expect(questionIndexes(SIM, 'short', null)).toEqual([0, 2, 4, 7, 8]);
    expect(questionIndexes(SIM, 'full', null)).toHaveLength(10);
  });
  it('the view numbers a short defense by segment, with the catalog question at each position', () => {
    const v = buildView(SIM, null, new Set([1]), [0, 2, 4, 7, 8]);
    expect(v.questions.map((q) => q.index)).toEqual([0, 1, 2, 3, 4]);
    expect(v.questions[1]).toMatchObject({ text: SIM.questions[2].text, answered: true, goodAnswer: SIM.questions[2].goodAnswer });
    expect(v).toMatchObject({ answered: 1, total: 5 });
  });
});

describe('startAssignment', () => {
  it('first start: one assignment session with one Try segment per question, under a per-student lock', async () => {
    mockQuery
      .mockResolvedValueOnce([[], 0]) // lock
      .mockResolvedValueOnce([[], 0]) // no assignment yet
      .mockResolvedValueOnce([[{ id: 's-new' }], 1]) // session insert
      .mockResolvedValueOnce([[], 1]) // assignment upsert
      .mockResolvedValueOnce([[{ session_id: 's-new', self_checks: [], started_at: '2026-12-30T10:00:00Z', completed_at: null }], 1])
      .mockResolvedValueOnce([[], 0]); // no answers yet
    const v = await startAssignment('e1', FULL, new Date('2026-12-30T10:00:00Z'));
    expect(sqlOf(0)).toContain('pg_advisory_xact_lock');
    expect(mockQuery.mock.calls[0][1].replacements.k).toBe('prep_assignment:e1:fde-returns-assistant');
    expect(sqlOf(2)).toContain("'running', 'assignment'");
    const segs = JSON.parse(mockQuery.mock.calls[2][1].replacements.segs);
    expect(segs).toHaveLength(10);
    expect(segs.every((s: { kind: string; state: string }) => s.kind === 'try' && s.state === 'pending')).toBe(true);
    expect(sqlOf(3)).toContain('ON CONFLICT (enrollment_id, simulation_id)');
    expect(v).toMatchObject({ sessionId: 's-new', answered: 0, total: 10 });
  });
  it('a short-scope first start records five segments and fixes that question set on the assignment', async () => {
    mockQuery
      .mockResolvedValueOnce([[], 0]).mockResolvedValueOnce([[], 0])
      .mockResolvedValueOnce([[{ id: 's-new' }], 1]).mockResolvedValueOnce([[], 1])
      .mockResolvedValueOnce([[{ session_id: 's-new', self_checks: [], started_at: '2026-12-30T10:00:00Z', completed_at: null, questions: [0, 2, 4, 7, 8] }], 1])
      .mockResolvedValueOnce([[], 0]);
    const v = await startAssignment('e1', SHORT);
    expect(JSON.parse(mockQuery.mock.calls[2][1].replacements.segs)).toHaveLength(5);
    expect(mockQuery.mock.calls[3][1].replacements.q).toBe('[0,2,4,7,8]');
    expect(sqlOf(3)).toContain('questions = EXCLUDED.questions');
    expect(v).toMatchObject({ total: 5 });
  });
  it('a second start returns the same session and creates nothing', async () => {
    mockQuery
      .mockResolvedValueOnce([[], 0])
      .mockResolvedValueOnce([[{ session_id: 's1', status: 'running' }], 1])
      .mockResolvedValueOnce([[{ session_id: 's1', self_checks: [], started_at: '2026-12-30T10:00:00Z', completed_at: null }], 1])
      .mockResolvedValueOnce([[{ segment_index: 3 }], 1]);
    const v = await startAssignment('e1', FULL);
    expect(mockQuery.mock.calls.some((c) => /INSERT/.test(String(c[0])))).toBe(false);
    expect(v).toMatchObject({ sessionId: 's1', answered: 1 });
  });
  it('reopens a paused or ended defense session instead of replacing it, so answers are kept', async () => {
    mockQuery
      .mockResolvedValueOnce([[], 0])
      .mockResolvedValueOnce([[{ session_id: 's1', status: 'ended' }], 1])
      .mockResolvedValueOnce([[], 1])
      .mockResolvedValueOnce([[{ session_id: 's1', self_checks: [], started_at: '2026-12-30T10:00:00Z', completed_at: null }], 1])
      .mockResolvedValueOnce([[], 0]);
    await startAssignment('e1', FULL);
    expect(sqlOf(2)).toContain("SET status = 'running', ended_at = NULL");
    expect(mockQuery.mock.calls.some((c) => /INSERT/.test(String(c[0])))).toBe(false);
  });
});

describe('getAssignment', () => {
  const all = SIM.questions.map((_, i) => ({ segment_index: i }));
  it('counts only scored Try answers in the assignment session, scoped to the student', async () => {
    mockQuery.mockResolvedValueOnce([[{ session_id: 's1', self_checks: [], started_at: '2026-12-30T10:00:00Z', completed_at: null }], 1]).mockResolvedValueOnce([[], 0]);
    await getAssignment('e1', FULL);
    expect(sqlOf(1)).toContain("status = 'done' AND kind = 'try'");
    expect(mockQuery.mock.calls[1][1].replacements).toEqual({ s: 's1', e: 'e1' });
  });
  it('writes completed_at once, only when it is not already set', async () => {
    mockQuery.mockResolvedValueOnce([[{ session_id: 's1', self_checks: [0, 1, 2, 3, 4], started_at: '2026-12-30T10:00:00Z', completed_at: null }], 1]).mockResolvedValueOnce([all, 10]);
    const now = new Date('2026-12-30T12:00:00Z');
    const v = await getAssignment('e1', FULL, now);
    expect(sqlOf(2)).toContain('completed_at IS NULL');
    expect(v.completedAt).toBe(now.toISOString());
  });
  it('never moves an existing completed_at', async () => {
    mockQuery.mockResolvedValueOnce([[{ session_id: 's1', self_checks: [0, 1, 2, 3, 4], started_at: '2026-12-30T10:00:00Z', completed_at: '2026-12-30T11:00:00Z' }], 1]).mockResolvedValueOnce([all, 10]);
    const v = await getAssignment('e1', FULL);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(v.completedAt).toBe('2026-12-30T11:00:00.000Z');
  });
  it('a student who has not started reads no attempts and writes nothing', async () => {
    const v = await getAssignment('e1', FULL);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(v.sessionId).toBeNull();
  });
});

describe('setSelfChecks', () => {
  it('stores only valid indexes, sorted and de-duplicated', async () => {
    mockQuery.mockResolvedValueOnce([[{ ok: 1 }], 1]).mockResolvedValueOnce([[{ session_id: 's1', self_checks: [0, 2], started_at: '2026-12-30T10:00:00Z', completed_at: null }], 1]);
    await setSelfChecks('e1', FULL, [2, 0, 2, 9]);
    expect(mockQuery.mock.calls[0][1].replacements).toMatchObject({ c: '[0,2]', e: 'e1', sim: 'fde-returns-assistant' });
  });
  it('is NotFound before the assignment is started', async () => {
    await expect(setSelfChecks('e1', FULL, [0])).rejects.toBeInstanceOf(AssignmentNotFoundError);
  });
});
