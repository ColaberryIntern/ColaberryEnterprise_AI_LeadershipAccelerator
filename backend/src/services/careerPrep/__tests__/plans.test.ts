const mockQuery = jest.fn();
const mockTransaction = jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn('tx'));
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a), transaction: (fn: (t: unknown) => Promise<unknown>) => mockTransaction(fn) } }));
const mockLoad = jest.fn();
jest.mock('../prepData', () => ({ loadPrepData: (...a: unknown[]) => mockLoad(...a) }));

import { activePlan, createPlan, NotYoursError, PastInterviewError } from '../plans';

const NOW = new Date('2026-11-16T18:00:00Z');
const data = () => ({
  enrollmentId: 'e1', firstName: null, sourceRefs: [], sessions: [], trend: [],
  interviews: [{ id: 'i1', source: 'real', company: 'Acme', role: 'R', type: 'technical', startsAt: new Date('2026-11-19T20:00:00Z'), targetReadiness: null, practiceUntil: null }],
  observations: [0, 1, 2].flatMap((d) => [
    { skill: 'pace_clarity', value: 40, source: 'video', observedAt: new Date(NOW.getTime() - d * 86_400_000) },
    { skill: 'few_fillers', value: 70, source: 'video', observedAt: new Date(NOW.getTime() - d * 86_400_000) },
  ]),
});

beforeEach(() => { mockQuery.mockReset(); mockLoad.mockReset(); mockTransaction.mockClear(); });

describe('createPlan', () => {
  it('builds on the server from the weakest scored skills and stores it, retiring the previous active plan in one transaction', async () => {
    mockLoad.mockResolvedValue(data());
    mockQuery.mockResolvedValueOnce([[], 0]).mockResolvedValueOnce([[], 0]).mockResolvedValueOnce([[{ id: 'pl1' }], 1]);
    const r = await createPlan('e1', { interviewId: 'i1', kind: 'days' }, NOW);
    expect(r.id).toBe('pl1');
    expect(r.plan.days.map((d) => d.date)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18']);
    expect(r.plan.days[0].segments[1].targetSkill).toBe('pace_clarity');
    expect(String(mockQuery.mock.calls[0][0])).toContain('pg_advisory_xact_lock');
    expect(String(mockQuery.mock.calls[1][0])).toContain("SET status = 'abandoned'");
    expect(mockQuery.mock.calls.slice(0, 3).every((c) => c[1].transaction === 'tx')).toBe(true);
    expect(mockTransaction).toHaveBeenCalledTimes(1);
  });

  it('JS R2: keeps the preparation hours for a day-by-day plan more than 3 days out, and drops them otherwise', async () => {
    const far = { ...data().interviews[0], id: 'i2', startsAt: new Date('2026-11-25T20:00:00Z') };
    mockLoad.mockResolvedValue({ ...data(), interviews: [...data().interviews, far] });
    mockQuery.mockResolvedValue([[{ id: 'pl' }], 1]);
    await createPlan('e1', { interviewId: 'i2', kind: 'days', prepHours: 8 }, NOW);
    expect(String(mockQuery.mock.calls[2][0])).toContain('prep_hours');
    expect(mockQuery.mock.calls[2][1].replacements.h).toBe(8);
    expect((await createPlan('e1', { interviewId: 'i2', kind: 'days', prepHours: 12 }, NOW)).assignment).toBe('full');
    expect((await createPlan('e1', { interviewId: 'i2', kind: 'days', prepHours: 2 }, NOW)).assignment).toBeUndefined();
    mockQuery.mockClear();
    await createPlan('e1', { interviewId: 'i1', kind: 'days', prepHours: 8 }, NOW); // exactly 3 days out
    expect(mockQuery.mock.calls[2][1].replacements.h).toBeNull();
    mockQuery.mockClear();
    await createPlan('e1', { interviewId: 'i2', kind: 'tonight', prepHours: 8 }, NOW);
    expect(mockQuery.mock.calls[2][1].replacements.h).toBeNull();
  });

  it('refuses an interview that is not this student\'s, writing nothing', async () => {
    mockLoad.mockResolvedValue(data());
    await expect(createPlan('e1', { interviewId: 'other', kind: 'days' }, NOW)).rejects.toBeInstanceOf(NotYoursError);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('ignores an unknown focus skill rather than inventing one', async () => {
    mockLoad.mockResolvedValue(data());
    mockQuery.mockResolvedValueOnce([[], 0]).mockResolvedValueOnce([[], 0]).mockResolvedValueOnce([[{ id: 'pl2' }], 1]);
    const r = await createPlan('e1', { interviewId: 'i1', kind: 'custom', minutes: 10, focusSkill: 'eye_contact' }, NOW);
    expect(r.plan.days[0].segments[1].targetSkill).toBe('pace_clarity');
    expect(mockQuery.mock.calls[2][1].replacements.f).toBeNull();
  });

  it('refuses to plan for an interview that has already started', async () => {
    mockLoad.mockResolvedValue(data());
    await expect(createPlan('e1', { interviewId: 'i1', kind: 'days' }, new Date('2026-11-19T20:30:00Z'))).rejects.toBeInstanceOf(PastInterviewError);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe('activePlan', () => {
  const own = () => mockQuery.mockResolvedValueOnce([[{ id: 'i1' }], 1]);
  it('reads the newest active plan, leaving out days already over, or null', async () => {
    own().mockResolvedValueOnce([[{ id: 'pl1', interview_id: 'i1', kind: 'days', minutes: 20, days: [{ date: '2026-11-16', segments: [] }, { date: '2026-11-17', label: 'Today', segments: [] }] }], 1]);
    const r = await activePlan('e1', 'i1', new Date('2026-11-17T18:00:00Z'));
    expect(r?.plan.days).toEqual([{ date: '2026-11-17', segments: [] }]); // yesterday dropped; any stored label ignored
    own().mockResolvedValueOnce([[], 0]);
    expect(await activePlan('e1', 'i1')).toBeNull();
  });
  it("refuses another student's interview", async () => {
    mockQuery.mockResolvedValueOnce([[], 0]);
    await expect(activePlan('e2', 'i1')).rejects.toBeInstanceOf(NotYoursError);
  });
  it('shows a plan saved Learn-first in record-first order, the order its sessions now run in', async () => {
    const segs = ['warmup', 'learn', 'try', 'cooldown'].map((kind) => ({ kind, title: kind, minutes: 1 }));
    own().mockResolvedValueOnce([[{ id: 'pl1', interview_id: 'i1', kind: 'days', minutes: 20, days: [{ date: '2026-11-17', segments: segs }] }], 1]);
    const r = await activePlan('e1', 'i1', new Date('2026-11-17T18:00:00Z'));
    expect(r?.plan.days[0].segments.map((s) => s.kind)).toEqual(['warmup', 'try', 'learn', 'cooldown']);
  });
});
