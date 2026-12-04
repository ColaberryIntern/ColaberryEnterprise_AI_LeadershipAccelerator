/**
 * EP5.2: an invited colleague can open their company's Enterprise Client page.
 *
 * Found in the EP5.1 live test (2026-12-04): the colleague signed in from their invite and got
 * "We couldn't load your AI project", because the page's read was manager-only. requireOrgMember
 * lets every roster member read, and tells the page whether they may invite.
 */
const mockOrgFindOne = jest.fn();
const mockOrgFindByPk = jest.fn();
const mockMemberFindOne = jest.fn();
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: any[]) => mockOrgFindOne(...a), findByPk: (...a: any[]) => mockOrgFindByPk(...a) },
  OrgMember: { findOne: (...a: any[]) => mockMemberFindOne(...a) },
}));
const mockOverview = jest.fn();
jest.mock('../../services/enterpriseIntake/enterpriseClientOverview', () => ({
  clientOverviewForOrg: (...a: any[]) => mockOverview(...a),
}));

import express from 'express';
import request from 'supertest';
import { requireOrgMember } from '../orgAuth';
import { handleOrgClientOverview } from '../../controllers/orgController';

const app = express();
app.use((req, _res, next) => { const sub = req.header('x-test-enrollment'); if (sub) (req as any).participant = { sub }; next(); });
app.get('/overview', requireOrgMember, handleOrgClientOverview);
// Surfaces errors passed to next() as a 500, the way the real app's error handler does.
app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(500).json({ error: 'x' }); });

const get = (sub?: string) => {
  const r = request(app).get('/overview');
  return sub ? r.set('x-test-enrollment', sub) : r;
};

beforeEach(() => {
  jest.resetAllMocks();
  mockOverview.mockResolvedValue({ client: { company: 'Acme' } });
});

describe('requireOrgMember + the client overview', () => {
  it('401 with no session, and never looks anything up', async () => {
    expect((await get()).status).toBe(401);
    expect(mockOrgFindOne).not.toHaveBeenCalled();
  });

  it('the owner reads their own org and may invite', async () => {
    mockOrgFindOne.mockResolvedValue({ id: 'org-own' });
    const res = await get('enr-owner');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ overview: { client: { company: 'Acme' } }, canInvite: true });
    expect(mockOverview).toHaveBeenCalledWith('org-own');
    expect(mockOrgFindOne.mock.calls[0][0].where).toEqual({ owner_enrollment_id: 'enr-owner' });
  });

  it('a roster manager may invite', async () => {
    mockOrgFindOne.mockResolvedValue(null);
    mockMemberFindOne.mockResolvedValue({ org_id: 'org-m', role: 'manager' });
    mockOrgFindByPk.mockResolvedValue({ id: 'org-m' });
    const res = await get('enr-mgr');
    expect(res.body.canInvite).toBe(true);
    expect(mockOverview).toHaveBeenCalledWith('org-m');
  });

  it('an invited colleague reads the same page, without the invite form', async () => {
    mockOrgFindOne.mockResolvedValue(null);
    mockMemberFindOne.mockResolvedValue({ org_id: 'org-c', role: 'member' });
    mockOrgFindByPk.mockResolvedValue({ id: 'org-c' });
    const res = await get('enr-colleague');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ overview: { client: { company: 'Acme' } }, canInvite: false });
    expect(mockOverview).toHaveBeenCalledWith('org-c');
  });

  it('the org comes only from the session: the oldest membership of that enrollment', async () => {
    mockOrgFindOne.mockResolvedValue(null);
    mockMemberFindOne.mockResolvedValue({ org_id: 'org-c', role: 'member' });
    mockOrgFindByPk.mockResolvedValue({ id: 'org-c' });
    await request(app).get('/overview?orgId=org-other').set('x-test-enrollment', 'enr-colleague');
    expect(mockMemberFindOne).toHaveBeenCalledWith({ where: { enrollment_id: 'enr-colleague' }, order: [['created_at', 'ASC']] });
    expect(mockOverview).toHaveBeenCalledWith('org-c');
  });

  it('403 for someone in no organization', async () => {
    mockOrgFindOne.mockResolvedValue(null);
    mockMemberFindOne.mockResolvedValue(null);
    expect((await get('enr-x')).status).toBe(403);
    expect(mockOverview).not.toHaveBeenCalled();
  });

  it('403 when the membership points at an org that no longer exists', async () => {
    mockOrgFindOne.mockResolvedValue(null);
    mockMemberFindOne.mockResolvedValue({ org_id: 'gone', role: 'member' });
    mockOrgFindByPk.mockResolvedValue(null);
    expect((await get('enr-x')).status).toBe(403);
  });

  it('a database error goes to the error handler, never swallowed', async () => {
    mockOrgFindOne.mockRejectedValue(Object.assign(new Error('db'), { name: 'ConnectionError' }));
    expect((await get('enr-owner')).status).toBe(500);
    expect(mockOverview).not.toHaveBeenCalled();
  });

  it('idempotent: the same colleague asking twice gets the same answer', async () => {
    mockOrgFindOne.mockResolvedValue(null);
    mockMemberFindOne.mockResolvedValue({ org_id: 'org-c', role: 'member' });
    mockOrgFindByPk.mockResolvedValue({ id: 'org-c' });
    const a = await get('enr-colleague');
    const b = await get('enr-colleague');
    expect(b.body).toEqual(a.body);
  });
});
