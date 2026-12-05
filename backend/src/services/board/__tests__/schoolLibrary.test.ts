jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
const mockStaffGrant = jest.fn();
jest.mock('../boardIdentity', () => ({ sqlIdentityDeps: { staffGrant: (...a: unknown[]) => mockStaffGrant(...a) } }));
jest.mock('../../../routes/campusRoutes', () => ({ logFailure: jest.fn(), sendValidated: jest.fn() }));

import { sqlSchoolLibraryStore, decideGlobal, reverseGlobal, summarize, type SchoolLibraryStore } from '../schoolLibrary';
import { sqlSchoolLibraryDeps } from '../../../routes/board/boardSchoolLibraryRoutes';

/** SE1.6 (CC-20261205-sch1): the School Library's SQL contract and who may decide. */
beforeEach(() => jest.clearAllMocks());

describe('sqlSchoolLibraryStore', () => {
  it('visible: never withdrawn, and only the viewer\'s cohort or Global-approved (no cohort means Global only)', async () => {
    mockQuery.mockResolvedValue([]);
    await sqlSchoolLibraryStore.visible('c1');
    await sqlSchoolLibraryStore.visible(null);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/withdrawn_at IS NULL AND \(cohort_id = :cohort OR global_status = 'approved'\)/);
    expect(opts.replacements).toEqual({ cohort: 'c1' });
    expect(mockQuery.mock.calls[1][1].replacements).toEqual({ cohort: '' }); // '' matches no cohort row
  });

  it('insert is idempotent at the database: ON CONFLICT (enrollment, key) DO NOTHING, null when it already existed', async () => {
    mockQuery.mockResolvedValueOnce([[]]);
    const id = await sqlSchoolLibraryStore.insert({ cohort_id: 'c1', submitter_enrollment_id: 'e1', submitter_email: 'a@b.co', submitter_name: 'A', idempotency_key: 'k',
      type: 'prompt', name: 'n', envelope: '{}', sha256: 'a'.repeat(64), check_result: { blocked: false, findings: [] }, global_status: 'none' });
    expect(id).toBeNull();
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(submitter_enrollment_id, idempotency_key\) DO NOTHING RETURNING id/);
  });

  it('transition is one conditional UPDATE on id + sha256 + the expected status, never on a withdrawn share', async () => {
    mockQuery.mockResolvedValueOnce([[{ id: 's1' }]]).mockResolvedValueOnce([[]]);
    expect(await sqlSchoolLibraryStore.transition('s1', ['pending'], 'approved', 'a'.repeat(64), 'm@colaberry.com', null)).toBe(true);
    expect(await sqlSchoolLibraryStore.transition('s1', ['pending'], 'approved', 'a'.repeat(64), 'm@colaberry.com', null)).toBe(false);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/WHERE id = :id AND sha256 = :sha AND global_status IN \(:from\) AND withdrawn_at IS NULL RETURNING id/);
    expect(opts.replacements).toMatchObject({ id: 's1', to: 'approved', from: ['pending'], by: 'm@colaberry.com' });
  });
});

describe('decide and reverse', () => {
  const store = { transition: jest.fn(async () => true) } as unknown as SchoolLibraryStore;
  it('no role is not_allowed and touches nothing; a mentor reverse is not_allowed', async () => {
    expect(await decideGlobal('s1', null, 'x', 'approve', 'a'.repeat(64), null, store)).toBe('not_allowed');
    expect(await reverseGlobal('s1', 'mentor', 'x', 'approved', 'a'.repeat(64), null, store)).toBe('not_allowed');
    expect(store.transition).not.toHaveBeenCalled();
  });
  it('reverse maps approved to reversed and rejected to approved', async () => {
    await reverseGlobal('s1', 'approver', 'ali', 'approved', 'a'.repeat(64), 'too narrow', store);
    await reverseGlobal('s1', 'approver', 'ali', 'rejected', 'a'.repeat(64), null, store);
    expect((store.transition as jest.Mock).mock.calls.map((c) => [c[1], c[2]])).toEqual([[['approved'], 'reversed'], [['rejected'], 'approved']]);
  });
  it('summarize: Global once approved, otherwise batch; created_at is ISO', () => {
    const row = { id: 's1', type: 'prompt', name: 'n', submitter_name: 'Ada', sha256: 'a', created_at: '2026-12-05 20:00:00+00' } as never;
    expect(summarize({ ...(row as object), global_status: 'approved' } as never)).toMatchObject({ scope: 'global', by: 'Ada', createdAt: '2026-12-05T20:00:00.000Z' });
    expect(summarize({ ...(row as object), global_status: 'pending' } as never).scope).toBe('batch');
  });
});

describe('deciderRole', () => {
  const who = (o: object) => ({ email: 'p@colaberry.com', name: 'P', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [], staff: false, ...o });
  it('approver first; staff with mgmt_role mentor is a mentor; other staff and students are nobody', async () => {
    expect(await sqlSchoolLibraryDeps.deciderRole(who({ isApprover: true }))).toBe('approver');
    mockStaffGrant.mockResolvedValueOnce({ role: 'mentor', extras: [], name: 'M' });
    expect(await sqlSchoolLibraryDeps.deciderRole(who({ staff: true }))).toBe('mentor');
    mockStaffGrant.mockResolvedValueOnce({ role: 'support', extras: [], name: 'S' });
    expect(await sqlSchoolLibraryDeps.deciderRole(who({ staff: true }))).toBeNull();
    expect(await sqlSchoolLibraryDeps.deciderRole(who({ known: false, student: { enrollmentId: 'e', cohortId: 'c', activeProjectId: null } }))).toBeNull();
    expect(mockStaffGrant).toHaveBeenCalledTimes(2); // a student is never looked up
  });
});
