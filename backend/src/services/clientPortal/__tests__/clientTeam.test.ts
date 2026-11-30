/**
 * EP1.7 team and access, service level: the roster is the company's own (owner first, no duplicates); roles
 * (owner and managers always admin, stored role else viewer); invite keeps the first role and reuses the quiet
 * idempotent invite; access requests are idempotent; staff cannot demote an owner or manager, cannot touch a
 * person outside the company, and every write is company-scoped.
 */
const mockQuery = jest.fn();
const mockOrgFind = jest.fn();
const mockMembers = jest.fn();
const mockPeople = jest.fn();
const mockClientRead = jest.fn();
const mockStaffRead = jest.fn();
const mockInvite = jest.fn();
const mockAdminFindAll = jest.fn();
const mockAdminFindByPk = jest.fn();
const mockTeamDestroy = jest.fn();
const mockAccessFindOne = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models', () => ({
  Organization: { findByPk: (...a: unknown[]) => mockOrgFind(...a) },
  OrgMember: { findAll: (...a: unknown[]) => mockMembers(...a) },
  Enrollment: { findAll: (...a: unknown[]) => mockPeople(...a) },
  AdminUser: { findAll: (...a: unknown[]) => mockAdminFindAll(...a), findByPk: (...a: unknown[]) => mockAdminFindByPk(...a) },
  ClientTeamMember: { name: 'ClientTeamMember', destroy: (...a: unknown[]) => mockTeamDestroy(...a) },
  ClientMember: { name: 'ClientMember' },
  ClientAccessRequest: { name: 'ClientAccessRequest', findOne: (...a: unknown[]) => mockAccessFindOne(...a) },
  ClientRequest: {},
}));
jest.mock('../../orgService', () => ({ inviteMembers: (...a: unknown[]) => mockInvite(...a) }));

/* eslint-disable import/first */
import * as reads from '../clientPortalReads';
import { clientTeamScreen } from '../clientTeam';
import { inviteColleague, createAccessRequest, inviteSchema } from '../clientTeamWrites';
import { setMemberRole, assignOurTeam, removeOurTeam, updateAccessRequest, TeamRefused, teamOverview } from '../staffTeam';
/* eslint-enable import/first */

const ORG = 'org-a';
const row = (v: Record<string, unknown>) => ({ ...v, get: (k: string) => v[k], update: jest.fn() });
function roster() {
  mockOrgFind.mockResolvedValue(row({ id: ORG, owner_enrollment_id: 'owner' }));
  mockMembers.mockResolvedValue([
    { enrollment_id: 'owner', email: 'o@c.test', role: 'manager', invite_status: 'active' },
    { enrollment_id: 'sam', email: 'sam@c.test', role: 'member', invite_status: 'active' },
    { enrollment_id: 'dana', email: 'dana@c.test', role: 'member', invite_status: 'invited' },
  ]);
  mockPeople.mockResolvedValue([{ id: 'owner', full_name: 'Jordan Lee', email: 'o@c.test' }, { id: 'sam', full_name: 'Sam Okafor', email: 'sam@c.test' }, { id: 'dana', full_name: 'Dana Reyes', email: 'dana@c.test' }]);
}

beforeEach(() => { jest.clearAllMocks(); roster(); });

describe('EP1.7 roster and the client screen', () => {
  it('the roster is the company\'s own people, owner first, each once', async () => {
    const r = await reads.companyRoster(ORG);
    expect(mockOrgFind.mock.calls[0][0]).toBe(ORG);
    expect(mockMembers.mock.calls[0][0].where).toEqual({ org_id: ORG });
    expect(r.map((p) => [p.enrollmentId, p.isOwner, p.manages])).toEqual([['owner', true, true], ['sam', false, false], ['dana', false, false]]);
  });

  it('roles: owner admin, stored role, else viewer; joined from the invite status; walled reads', async () => {
    // Typed loosely on purpose: the fake only needs the model's name to pick its rows.
    jest.spyOn(reads, 'clientRead').mockImplementation((async (m: { name?: string }) => (m.name === 'ClientMember' ? [row({ enrollment_id: 'sam', portal_role: 'contributor' })] : [])) as never);
    jest.spyOn(reads, 'staffDisplayNames').mockResolvedValue(new Map());
    const s = await clientTeamScreen(ORG);
    expect(s.theirs.map((p) => [p.name, p.role, p.joined])).toEqual([['Jordan Lee', 'admin', true], ['Sam Okafor', 'contributor', true], ['Dana Reyes', 'viewer', false]]);
    for (const c of (reads.clientRead as unknown as jest.Mock).mock.calls) expect(c[1]).toBe(ORG);
  });
});

describe('EP1.7 client writes', () => {
  it('invite: valid input only; reuses the business invite; first role kept (ON CONFLICT DO NOTHING)', async () => {
    expect(inviteSchema.safeParse({ email: 'not-an-email', role: 'viewer' }).success).toBe(false);
    expect(inviteSchema.safeParse({ email: 'a@b.test', role: 'admin' }).success).toBe(false);
    expect(inviteSchema.safeParse({ email: 'A@B.test ', role: 'viewer' })).toMatchObject({ success: true, data: { email: 'a@b.test' } });
    mockInvite.mockResolvedValue([{ enrollment_id: 'new-1' }]);
    await inviteColleague(ORG, 'owner', { email: 'new@c.test', role: 'contributor' });
    expect(mockInvite).toHaveBeenCalledWith(ORG, 'owner', { emails: ['new@c.test'] });
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/ON CONFLICT \(org_id, enrollment_id\) DO NOTHING/);
    expect(opts.replacements).toEqual({ orgId: ORG, enrollmentId: 'new-1', role: 'contributor' });
  });

  it('access request: visible to the client, idempotent on its key', async () => {
    mockQuery.mockResolvedValueOnce([{ id: 'ar1' }]);
    expect(await createAccessRequest(ORG, 'sam', { system: 'Procore', clientKey: 'k1' })).toEqual({ created: true, id: 'ar1' });
    expect(mockQuery.mock.calls[0][0]).toMatch(/VALUES \(:orgId, true,[\s\S]*ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    mockQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'ar1' }]);
    expect(await createAccessRequest(ORG, 'sam', { system: 'Procore', clientKey: 'k1' })).toEqual({ created: false, id: 'ar1' });
  });
});

describe('EP1.7 staff team', () => {
  it('role: owner/manager locked (400), outside the company 404, otherwise one upsert', async () => {
    await expect(setMemberRole(ORG, 'owner', 'viewer')).rejects.toMatchObject({ status: 400 });
    await expect(setMemberRole(ORG, 'stranger', 'viewer')).rejects.toBeInstanceOf(TeamRefused);
    await setMemberRole(ORG, 'sam', 'admin');
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id, enrollment_id\) DO UPDATE SET portal_role = EXCLUDED.portal_role/);
    expect(mockQuery.mock.calls[0][1].replacements).toEqual({ orgId: ORG, enrollmentId: 'sam', portalRole: 'admin' });
  });

  it('our team: unknown staff 404; assignment upserts, internal unless ticked; removal is company-scoped', async () => {
    mockAdminFindByPk.mockResolvedValueOnce(null);
    await expect(assignOurTeam(ORG, { adminUserId: '11111111-2222-4333-8444-555555555555', role: 'account_lead', clientVisible: false })).rejects.toMatchObject({ status: 404 });
    mockAdminFindByPk.mockResolvedValueOnce({ id: 'a1' });
    await assignOurTeam(ORG, { adminUserId: '11111111-2222-4333-8444-555555555555', role: 'account_lead', clientVisible: false });
    expect(mockQuery.mock.calls[0][1].replacements).toMatchObject({ orgId: ORG, visible: false, role: 'account_lead' });
    mockTeamDestroy.mockResolvedValueOnce(0);
    await expect(removeOurTeam(ORG, 'other')).rejects.toMatchObject({ status: 404 });
    expect(mockTeamDestroy.mock.calls[0][0].where).toEqual({ id: 'other', org_id: ORG });
  });

  it('access requests: company-scoped update; another company\'s id is 404', async () => {
    const r = row({ id: 'ar1' });
    mockAccessFindOne.mockResolvedValueOnce(r);
    await updateAccessRequest(ORG, 'ar1', { status: 'granted' });
    expect(mockAccessFindOne.mock.calls[0][0].where).toEqual({ id: 'ar1', org_id: ORG });
    expect(r.update.mock.calls[0][0]).toMatchObject({ status: 'granted' });
    mockAccessFindOne.mockResolvedValueOnce(null);
    await expect(updateAccessRequest(ORG, 'x', { status: 'granted' })).rejects.toMatchObject({ status: 404 });
  });

  it('overview marks owner and managers as locked admins and lists human staff only', async () => {
    jest.spyOn(reads, 'staffRead').mockResolvedValue([] as never);
    mockAdminFindAll.mockResolvedValue([{ id: 'a1', display_name: 'William', email: 'w@colaberry.com' }]);
    const o = await teamOverview(ORG);
    expect(o.people[0]).toMatchObject({ enrollmentId: 'owner', role: 'admin', locked: true });
    expect(mockAdminFindAll.mock.calls[0][0].where).toEqual({ is_ai_operated: false });
    expect(o.staff).toEqual([{ id: 'a1', name: 'William' }]);
  });
});
