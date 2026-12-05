jest.mock('../../../models', () => ({ Enrollment: {}, Cohort: {}, CommunityMember: {} }));
jest.mock('../../access/staffAccess', () => ({ isStaffEnrollment: jest.fn() }));
jest.mock('../../subscriptionService', () => ({ activeCompEnrollmentIds: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({}));

import { schoolStudentFor, forgetSchoolAccess, CACHE_TTL_MS, type SchoolAccessDeps, type CandidateRow } from '../schoolAccess';

/** SE1.1 (CC-20261205-sch1): only paid, comped or staff students reach SYNAPSE School, and the check fails CLOSED. */

const T0 = Date.parse('2026-12-07T15:00:00Z');
const row = (o: Partial<CandidateRow>): CandidateRow => ({
  id: 'e1', cohort_id: 'c1', active_project_id: null, full_name: 'Ada Lovelace', payment_status: 'pending', enrollment_type: 'standard',
  access_starts_at: null, created_at: '2026-11-01T00:00:00Z', communityMember: null, ...o,
});
function fake(rows: CandidateRow[], o: { staff?: string[]; comp?: string[]; cohortType?: string; fail?: boolean } = {}): SchoolAccessDeps & { calls: number } {
  const d = {
    calls: 0,
    async candidates() { d.calls++; if (o.fail) throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); return rows; },
    async cohort() { return { cohort_type: o.cohortType ?? 'standard' }; },
    async isStaff(id: string) { return (o.staff ?? []).includes(id); },
    async hasComp(id: string) { return (o.comp ?? []).includes(id); },
  };
  return d;
}

beforeEach(() => forgetSchoolAccess());

describe('who gets in', () => {
  it.each([
    ['paid', [row({ payment_status: 'paid' })], {}],
    ['comped (Free Access)', [row({})], { comp: ['e1'] }],
    ['staff', [row({})], { staff: ['e1'] }],
    ['business owner workspace', [row({})], { cohortType: 'business' }],
  ])('%s is a student', async (_n, rows, o) => {
    const s = await schoolStudentFor('ada@example.com', fake(rows as CandidateRow[], o as any), T0);
    expect(s).toEqual({ enrollmentId: 'e1', cohortId: 'c1', activeProjectId: null, name: 'Ada Lovelace' });
  });

  it.each([
    ['unpaid', [row({})]],
    ['explorer', [row({ enrollment_type: 'explorer' })]],
    ['no enrollment', []],
    ['paid but access deferred', [row({ payment_status: 'paid', access_starts_at: '2027-01-05T00:00:00Z' })]],
  ])('%s is refused', async (_n, rows) => {
    expect(await schoolStudentFor('ada@example.com', fake(rows as CandidateRow[]), T0)).toBeNull();
  });

  it('judges the SAME enrollment the portal magic link signs into (pickBestEnrollment), not "any row"', async () => {
    // A paid row and a newer explorer row: the paid one wins, as in requestMagicLink.
    const rows = [row({ id: 'old-paid', payment_status: 'paid', created_at: '2026-01-01' }), row({ id: 'new-explorer', enrollment_type: 'explorer', created_at: '2026-12-01' })];
    expect((await schoolStudentFor('ada@example.com', fake(rows), T0))!.enrollmentId).toBe('old-paid');
  });
});

describe('fails closed and caches at most a day', () => {
  it('a lookup error refuses, logs a classified warning, and is NOT cached', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const broken = fake([], { fail: true });
    expect(await schoolStudentFor('ada@example.com', broken, T0)).toBeNull();
    expect(warn.mock.calls[0][0]).toContain('"error_class":"SequelizeConnectionError"');
    const healthy = fake([row({ payment_status: 'paid' })]);
    expect(await schoolStudentFor('ada@example.com', healthy, T0 + 1)).not.toBeNull(); // retried at once, not stuck refused
    warn.mockRestore();
  });

  it('a confirmed answer is reused for 24 h, re-read after, and forgetSchoolAccess re-reads at once', async () => {
    const d = fake([row({ payment_status: 'paid' })]);
    await schoolStudentFor('Ada@Example.com', d, T0);
    await schoolStudentFor('ada@example.com', d, T0 + CACHE_TTL_MS - 1);
    expect(d.calls).toBe(1);
    await schoolStudentFor('ada@example.com', d, T0 + CACHE_TTL_MS);
    expect(d.calls).toBe(2);
    forgetSchoolAccess('ada@example.com');
    await schoolStudentFor('ada@example.com', d, T0 + CACHE_TTL_MS + 1);
    expect(d.calls).toBe(3);
  });

  it('access that ends is seen after the cache entry is gone', async () => {
    const rows = [row({ payment_status: 'paid' })];
    const d = fake(rows);
    expect(await schoolStudentFor('ada@example.com', d, T0)).not.toBeNull();
    rows[0].payment_status = 'refunded';
    forgetSchoolAccess();
    expect(await schoolStudentFor('ada@example.com', d, T0 + 1)).toBeNull();
  });

  it('a NO is never cached: the minute an unpaid student pays, they get in', async () => {
    const rows = [row({})];
    const d = fake(rows);
    expect(await schoolStudentFor('ada@example.com', d, T0)).toBeNull();
    rows[0].payment_status = 'paid';
    expect(await schoolStudentFor('ada@example.com', d, T0 + 1)).not.toBeNull();
    expect(d.calls).toBe(2);
  });

  it('blank or malformed emails never reach the database', async () => {
    const d = fake([row({ payment_status: 'paid' })]);
    for (const e of ['', '   ', 'nope', null as unknown as string]) expect(await schoolStudentFor(e, d, T0)).toBeNull();
    expect(d.calls).toBe(0);
  });
});
