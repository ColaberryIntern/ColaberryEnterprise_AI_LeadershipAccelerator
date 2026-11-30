/**
 * EP1.1 requireClientPortal / requirePortalRole: company from the session only, 401 / 403 / 404-off,
 * and the role every kind of caller gets.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFindByPk = jest.fn();
const mockClientMemberFindOne = jest.fn();
jest.mock('../../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFindByPk(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFindOne(...a) },
}));

import type { Request, Response } from 'express';
import { requireClientPortal, requirePortalRole } from '../clientPortalAccess';

const row = (v: Record<string, unknown>) => ({ ...v, get: (k: string) => v[k] });
const ORG = 'org-a';

function call(sub?: string, extra: Partial<Request> = {}) {
  const req = { participant: sub ? { sub } : undefined, params: {}, query: {}, ...extra } as unknown as Request;
  const res = { statusCode: 200, body: undefined as unknown, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } };
  const next = jest.fn();
  return { req, res: res as unknown as Response & { statusCode: number }, next, run: () => requireClientPortal(req, res as unknown as Response, next) };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOrgFindOne.mockResolvedValue(null);
  mockMemberFindOne.mockResolvedValue(null);
  mockPortalFindByPk.mockResolvedValue(row({ enabled: true }));
  mockClientMemberFindOne.mockResolvedValue(null);
});

describe('requireClientPortal', () => {
  it('401 without a session', async () => {
    const c = call();
    await c.run();
    expect(c.res.statusCode).toBe(401);
    expect(c.next).not.toHaveBeenCalled();
  });

  it('403 when the caller is in no company', async () => {
    const c = call('e1');
    await c.run();
    expect(c.res.statusCode).toBe(403);
  });

  it('404 when the company switch is off, and when it has never been set', async () => {
    mockOrgFindOne.mockResolvedValue({ id: ORG });
    mockPortalFindByPk.mockResolvedValueOnce(row({ enabled: false })).mockResolvedValueOnce(null);
    for (let i = 0; i < 2; i++) {
      const c = call('owner');
      await c.run();
      expect(c.res.statusCode).toBe(404);
      expect(c.next).not.toHaveBeenCalled();
    }
  });

  it('owner: their company, admin role; the company never comes from the request', async () => {
    mockOrgFindOne.mockResolvedValue({ id: ORG });
    const c = call('owner', { params: { orgId: 'org-evil' }, query: { org_id: 'org-evil' } } as Partial<Request>);
    await c.run();
    expect(c.next).toHaveBeenCalledWith();
    expect(c.req.clientPortal).toEqual({ orgId: ORG, portalRole: 'admin' });
    expect(mockOrgFindOne.mock.calls[0][0].where).toEqual({ owner_enrollment_id: 'owner' });
    expect(mockPortalFindByPk).toHaveBeenCalledWith(ORG);
  });

  it('roster manager: admin; plain member: stored role, else viewer', async () => {
    mockMemberFindOne.mockResolvedValue({ org_id: ORG, role: 'manager' });
    let c = call('mgr');
    await c.run();
    expect(c.req.clientPortal).toEqual({ orgId: ORG, portalRole: 'admin' });

    mockMemberFindOne.mockResolvedValue({ org_id: ORG, role: 'member' });
    mockClientMemberFindOne.mockResolvedValue(row({ portal_role: 'contributor' }));
    c = call('m1');
    await c.run();
    expect(c.req.clientPortal).toEqual({ orgId: ORG, portalRole: 'contributor' });
    expect(mockClientMemberFindOne.mock.calls[0][0].where).toEqual({ org_id: ORG, enrollment_id: 'm1' });

    mockClientMemberFindOne.mockResolvedValue(null);
    c = call('m2');
    await c.run();
    expect(c.req.clientPortal).toEqual({ orgId: ORG, portalRole: 'viewer' });
  });

  it('a database error goes to the error handler, never a silent pass', async () => {
    mockOrgFindOne.mockRejectedValue(new Error('db down'));
    const c = call('e1');
    await c.run();
    expect(c.next).toHaveBeenCalledWith(expect.any(Error));
    expect(c.req.clientPortal).toBeUndefined();
  });
});

describe('requirePortalRole', () => {
  const run = (role: string | undefined, min: 'viewer' | 'contributor' | 'admin') => {
    const req = { clientPortal: role ? { orgId: ORG, portalRole: role } : undefined } as unknown as Request;
    const res = { statusCode: 200, status(c: number) { this.statusCode = c; return this; }, json() { return this; } };
    const next = jest.fn();
    requirePortalRole(min)(req, res as unknown as Response, next);
    return { status: res.statusCode, passed: next.mock.calls.length === 1 };
  };
  it('viewer < contributor < admin', () => {
    expect(run('viewer', 'contributor')).toEqual({ status: 403, passed: false });
    expect(run('contributor', 'contributor')).toEqual({ status: 200, passed: true });
    expect(run('contributor', 'admin')).toEqual({ status: 403, passed: false });
    expect(run('admin', 'viewer')).toEqual({ status: 200, passed: true });
    expect(run(undefined, 'viewer')).toEqual({ status: 403, passed: false });
  });
});
