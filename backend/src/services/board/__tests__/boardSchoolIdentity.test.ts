jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../factory/govContractsList', () => ({ listGovContractsFor: jest.fn() }));

import { resolveBoardIdentity, type IdentityDeps } from '../boardIdentity';
import { sqlBoardSessionStore, SESSION_TTL_DAYS, startSignIn } from '../boardSessionService';
import { decideLibraryAccess } from '../../library/libraryAccess';

/**
 * SE1.1 (CC-20261205-sch1). A student is a separate identity flag, never `known`: `known` gates the intern Library
 * audiences, staff presence names and the 6-digit staff sign-in (boardRoutes start uses `.known`), none of which a
 * student may reach.
 */
const deps = (over: Partial<IdentityDeps> = {}): IdentityDeps => ({
  approvers: () => ['ali@colaberry.com'], staffGrant: async () => null, adminLogin: async () => null,
  govMemberProjects: async () => [], agentDomains: async () => [], enrolledName: async () => null, ...over,
});
const STUDENT = { enrollmentId: 'e1', cohortId: 'c1', activeProjectId: 'p1', name: 'Ada Lovelace' };

describe('student identity', () => {
  it('an entitled student carries `student`, their portal name, and stays known:false', async () => {
    const who = await resolveBoardIdentity('Ada@Example.com', deps({ schoolStudent: async () => STUDENT }));
    expect(who.student).toEqual({ enrollmentId: 'e1', cohortId: 'c1', activeProjectId: 'p1' });
    expect(who.known).toBe(false);
    expect(who.name).toBe('Ada Lovelace');
    expect(who.sections).toEqual([]);
  });

  it('a student-only identity is "unknown" to the Library, so no intern audiences open', () => {
    const access = decideLibraryAccess({
      identity: { email: 'ada@example.com', known: false, isApprover: false, sections: [] }, libraryApprovers: [],
      linked: { clear: true } as never, internship: { ok: true, states: [] }, gate: 'everyone',
    });
    expect(access).toMatchObject({ role: 'unknown', canUse: false, audiences: [] });
  });

  it('no school lookup (or a refused one) leaves the identity exactly as before: no `student` key at all', async () => {
    const a = await resolveBoardIdentity('stranger@x.com', deps());
    const b = await resolveBoardIdentity('stranger@x.com', deps({ schoolStudent: async () => null }));
    expect('student' in a).toBe(false);
    expect(b).toEqual(a);
  });

  it('a staff member who is also entitled keeps their staff identity AND gets `student`', async () => {
    const who = await resolveBoardIdentity('kes@colaberry.com', deps({
      staffGrant: async () => ({ role: 'support', extras: [], name: 'Kes' }), schoolStudent: async () => STUDENT,
    }));
    expect(who.known).toBe(true); expect(who.staff).toBe(true); expect(who.name).toBe('Kes');
    expect(who.student?.enrollmentId).toBe('e1');
  });
});

describe('sliding session (M0 Q5)', () => {
  it('touchSession pushes expires_at to 30 days out, never shortens it, and never revives a revoked or expired row', async () => {
    mockQuery.mockResolvedValue([[], 0]);
    await sqlBoardSessionStore.touchSession('s1');
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/expires_at = GREATEST\(expires_at, NOW\(\) \+ make_interval\(days => :days\)\)/);
    expect(sql).toMatch(/revoked_at IS NULL AND expires_at > NOW\(\)/);
    expect(opts.replacements).toEqual({ id: 's1', days: SESSION_TTL_DAYS });
  });
});

describe('AC6: a student-only identity never gets the 6-digit staff code', () => {
  it("POST /api/board/session/start's own composition (startSignIn + resolveBoardIdentity(...).known) sends nothing to a student", async () => {
    const send = jest.fn(async () => true);
    const insertCode = jest.fn();
    const store = { countCodesSince: jest.fn(async () => 0), insertCode } as unknown as Parameters<typeof startSignIn>[4];
    const isKnown = async (e: string) => (await resolveBoardIdentity(e, deps({ schoolStudent: async () => STUDENT }))).known;
    expect(await startSignIn('ada@example.com', 'a'.repeat(48), isKnown, send, store)).toBe('unknown');
    expect(send).not.toHaveBeenCalled();
    expect(insertCode).not.toHaveBeenCalled();
  });
});
