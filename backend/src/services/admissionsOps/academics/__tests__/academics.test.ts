// AO6.2 Academics: anniversaries from the conversion date (month ends, Feb 29), the at-risk rule, nudges, an empty
// cohort, attendance only once sessions are held.
const mockQ = { cohorts: jest.fn(), students: jest.fn(), status: jest.fn(), members: jest.fn() };
jest.mock('../academicsQueries', () => ({
  readCohorts: (...a: unknown[]) => mockQ.cohorts(...a), readCohortStudents: (...a: unknown[]) => mockQ.students(...a),
  readStatusMix: (...a: unknown[]) => mockQ.status(...a), readMembers: (...a: unknown[]) => mockQ.members(...a),
}));
const mockCompletion = jest.fn();
jest.mock('../../../progression/milestoneService', () => ({ getCurriculumCompletion: (...a: unknown[]) => mockCompletion(...a) }));

import { atRisk, buildAcademics, nextAnniversary, nudgeFor } from '../academicsOverview';
import type { StudentRow } from '../academicsQueries';

const NOW = new Date('2026-12-02T16:00:00.000Z');
const D = (s: string) => Date.parse(`${s}T15:00:00Z`);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const stu = (over: Partial<StudentRow> = {}): StudentRow => ({ id: 'e1', full_name: 'Priya', cohort_id: 'c1', enrolled_at: '2026-11-01T00:00:00Z', attendance_score: 90, started: true,
  last_activity: '2026-12-01T00:00:00Z', assessment: null, payment_problem: false, curriculum_complete: false, ...over });

describe('AO6.2 anniversaries count from the conversion date', () => {
  it('monthly from Jan 31: Feb 28, then back to Mar 31 (clamps in short months and recovers)', () => {
    expect(day(nextAnniversary(D('2026-01-31'), 'monthly', D('2026-02-01')))).toBe('2026-02-28');
    expect(day(nextAnniversary(D('2026-01-31'), 'monthly', D('2026-03-01')))).toBe('2026-03-31');
    expect(day(nextAnniversary(D('2026-01-31'), 'monthly', D('2026-04-01')))).toBe('2026-04-30');
  });
  it('annual from Feb 29: Feb 28 in a common year, Feb 29 again in a leap year', () => {
    expect(day(nextAnniversary(D('2024-02-29'), 'annual', D('2026-01-01')))).toBe('2026-02-28');
    expect(day(nextAnniversary(D('2024-02-29'), 'annual', D('2028-01-01')))).toBe('2028-02-29');
  });
  it('the anniversary is from the conversion, never the cohort: same cohort, different conversions, different days', () => {
    expect(day(nextAnniversary(D('2026-10-14'), 'monthly', D('2026-12-02')))).toBe('2026-12-14');
    expect(day(nextAnniversary(D('2026-10-29'), 'monthly', D('2026-12-02')))).toBe('2026-12-29');
  });
  it('a conversion today is its own anniversary from today; the year boundary rolls', () => {
    expect(day(nextAnniversary(D('2026-12-02'), 'monthly', D('2026-12-02')))).toBe('2026-12-02');
    expect(day(nextAnniversary(D('2025-12-31'), 'monthly', D('2027-01-01')))).toBe('2027-01-31');
  });
});

describe('AO6.2 the at-risk rule and nudges', () => {
  it('payment first, then the assessment, then attendance (only once sessions are held), then 7 days inactive', () => {
    expect(atRisk(stu({ payment_problem: true, attendance_score: 10 }), NOW, true)).toBe('Recurring payment is past due');
    expect(atRisk(stu({ assessment: 'at_risk' }), NOW, true)).toBe('Assessment: at risk');
    expect(atRisk(stu({ attendance_score: 40 }), NOW, true)).toBe('Attendance 40%');
    expect(atRisk(stu({ attendance_score: 0 }), NOW, false)).toBeNull(); // no sessions yet: 0 is not a measurement
    expect(atRisk(stu({ last_activity: '2026-11-20T00:00:00Z' }), NOW, true)).toBe('No activity for 12 days');
    expect(atRisk(stu(), NOW, true)).toBeNull();
  });
  it('one suggested step each; not started only counts once the class has met', () => {
    expect(nudgeFor(stu({ payment_problem: true }), NOW, true)).toEqual({ changed: 'Recurring payment is past due', step: 'Resolve the payment first, then re-engage' });
    expect(nudgeFor(stu({ started: false, last_activity: null }), NOW, true)).toEqual({ changed: 'Has not started a card in 31 days', step: 'Personal check-in; offer an AI help session' });
    expect(nudgeFor(stu({ started: false, last_activity: null }), NOW, false)).toBeNull();
    expect(nudgeFor(stu({ attendance_score: 40 }), NOW, true)?.step).toBe('Call about attendance');
    expect(nudgeFor(stu(), NOW, true)).toBeNull();
  });
});

describe('AO6.2 the overview', () => {
  const COHORT = (over = {}) => ({ id: 'c1', name: 'December 2026', start_date: '2026-12-01', program: 'AI Systems Architect', first_session: '2026-11-25', last_session: '2027-02-20', students: 2, attendance: 80, low_attendance: 1, not_started: 1, ...over });
  beforeEach(() => {
    jest.clearAllMocks();
    mockQ.cohorts.mockResolvedValue([COHORT(), COHORT({ id: 'c2', name: 'Empty', students: 0, attendance: null, low_attendance: 0, not_started: 0 }), COHORT({ id: 'c3', name: 'January', first_session: '2027-01-05', attendance: 0, not_started: 2 })]);
    mockQ.students.mockResolvedValue([stu(), stu({ id: 'e2', full_name: 'Dana', payment_problem: true }), stu({ id: 'e3', cohort_id: 'c3', attendance_score: 0, started: false, last_activity: null })]);
    mockQ.status.mockResolvedValue([{ status: 'active', n: 120 }, { status: 'withdrawn', n: 26 }]);
    mockQ.members.mockResolvedValue([{ enrollment_id: 'm1', full_name: 'A', plan: 'monthly', converted_at: '2026-10-14T15:00:00Z' }, { enrollment_id: 'm2', full_name: 'B', plan: 'annual', converted_at: '2025-06-01T15:00:00Z' }]);
    mockCompletion.mockImplementation(async (id: string) => ({ complete: false, incompleteWeeks: [], cohortStart: null, weeks: [{ week: 1, graded: 4, completed: id === 'e1' ? 2 : 1 }] }));
  });
  it('per cohort: completion from the curriculum definition; an empty cohort reads null, not 0; attendance only once sessions are held', async () => {
    const a = await buildAcademics(NOW);
    expect(a.cohorts.find((c) => c.id === 'c1')).toMatchObject({ sessions_held: true, average_completion: 38, attendance: 80, at_risk: 1 });
    expect(a.cohorts.find((c) => c.id === 'c2')).toMatchObject({ students: 0, average_completion: null, at_risk: 0 });
    expect(a.cohorts.find((c) => c.id === 'c3')).toMatchObject({ sessions_held: false, attendance: null, not_started: null, at_risk: 0 });
  });
  it('nudges put a failing payment first; status mix has every status with its share; anniversaries this month from conversion dates', async () => {
    const a = await buildAcademics(NOW);
    expect(a.nudges.map((n) => n.name)).toEqual(['Dana']);
    expect(a.status_mix).toEqual([{ status: 'active', n: 120, share: 82.2 }, { status: 'completed', n: 0, share: 0 }, { status: 'suspended', n: 0, share: 0 }, { status: 'withdrawn', n: 26, share: 17.8 }]);
    expect(a.membership).toMatchObject({ members: 2, anniversaries_this_month: 1, next_30_days: [{ enrollment_id: 'm1', anniversary: '2026-12-14', converted_on: '2026-10-14' }] });
    expect(a.completion).toEqual({ finished_all_cards: 0, certificates_issued: null });
    expect(a.not_read.map((n) => n.what)).toContain('Certificates issued');
  });
  it('one student\'s curriculum read failing shows that student as unknown and is logged; the page still builds', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockCompletion.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'SequelizeConnectionError' }));
    const a = await buildAcademics(NOW);
    expect(a.cohorts).toHaveLength(3);
    expect(String(warn.mock.calls[0][0])).toContain('admissions_ops_completion_failed');
    warn.mockRestore();
  });
});

describe('AO6.2 month and first-day boundaries', () => {
  beforeEach(() => {
    mockQ.students.mockResolvedValue([]);
    mockQ.status.mockResolvedValue([]);
    mockCompletion.mockResolvedValue({ complete: false, incompleteWeeks: [], cohortStart: null, weeks: [] });
  });
  it('late in the month, an anniversary earlier this month still counts this month', async () => {
    mockQ.cohorts.mockResolvedValue([]);
    mockQ.members.mockResolvedValue([{ enrollment_id: 'm1', full_name: 'A', plan: 'monthly', converted_at: '2026-11-01T15:00:00Z' }, { enrollment_id: 'm2', full_name: 'B', plan: 'monthly', converted_at: '2026-11-30T15:00:00Z' }]);
    const a = await buildAcademics(new Date('2026-12-28T16:00:00.000Z'));
    expect(a.membership.anniversaries_this_month).toBe(2); // Dec 1 (already past) and Dec 30
    expect(a.membership.next_30_days.map((m) => m.anniversary)).toEqual(['2026-12-30', '2027-01-01']);
  });
  it('on the first session\'s own day the class has not been measured yet: attendance stays null', async () => {
    mockQ.members.mockResolvedValue([]);
    mockQ.cohorts.mockResolvedValue([{ id: 'c1', name: 'December', start_date: '2026-12-01', program: null, first_session: '2026-12-02', last_session: '2027-02-20', students: 31, attendance: 0, low_attendance: 27, not_started: 31 }]);
    const a = await buildAcademics(NOW); // NOW is 2026-12-02
    expect(a.cohorts[0]).toMatchObject({ sessions_held: false, attendance: null, not_started: null, at_risk: 0 });
  });
});
