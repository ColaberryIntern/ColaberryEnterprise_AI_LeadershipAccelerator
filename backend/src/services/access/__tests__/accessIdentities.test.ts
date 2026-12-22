jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks')
  .envModuleMock({ jwtSecret: 'test-secret' }));

import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import { adminAllowedSections, requireFullAdmin } from '../../../middlewares/authMiddleware';
import { MGMT_ROLES } from '../mgmtRoles';

/**
 * AN1.2 (Admin Navigation): the frontend's frozen access snapshot is keyed by IDENTITY, and every identity's
 * sections come from HERE, the backend's own `adminAllowedSections`, never from a hand copy of the role table.
 *
 * The fixture `frontend/src/adminOs/__fixtures__/accessIdentities.json` is written by this file
 * (`WRITE_ACCESS_IDENTITIES=1 npx jest accessIdentities`) and, on every other run, this test fails when any
 * row disagrees with what the backend says today. A role change in mgmtRoles.ts therefore fails here until
 * the fixture is regenerated, which is the moment someone has to look at the nav snapshot it feeds.
 *
 * Rows (an identity is `(adminRole, mgmtRole, extras, hasPortalAccount)`):
 *   - every MGMT_ROLES role with no extras, including roles nobody holds today;
 *   - every (role, extras) combination held in production on 2026-12-22 (roles only: no names, no counts);
 *   - the legacy logins: super_admin and admin with no mgmt role, each with and without a linked portal
 *     account (the sidebar's AI Training link reads hasPortalAccount), and sales.
 * A bridge-minted staff token carries role super_admin for owner and admin otherwise (mintMgmtAdminToken) and
 * always has a portal account. `ai_staff` logins are not admin identities: requireAnyAdmin refuses them /me.
 */

const FIXTURE = path.resolve(__dirname, '../../../../../frontend/src/adminOs/__fixtures__/accessIdentities.json');

/** (mgmt role, extra sections) pairs held in production, read 2026-12-22 from community_members. */
const PRODUCTION_COMBOS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['admin', []], ['communications', ['agents']], ['community_organizer', []], ['curriculum', []],
  ['curriculum', ['agents']], ['gov_proposals', []], ['internship_review', ['agents']],
  ['lead_intake', ['admissions_ops', 'agents']], ['marketing', []], ['marketing', ['agents']], ['owner', []],
  ['platform', ['agents', 'orchestration_health']], ['product_experience', ['agents']], ['recruiter', ['agents']],
  ['revenue', ['agents']], ['support', []], ['support', ['dashboard']],
];

interface Identity {
  id: string; adminRole: string; mgmtRole: string | null; extras: string[]; hasPortalAccount: boolean;
  sections: string[]; isFullAdmin: boolean; isScopedRep: boolean; origins: string[];
}

const verify = jwt.verify as unknown as jest.Mock;

/** Whether the real requireFullAdmin gate admits this identity. */
function passesFullAdmin(adminRole: string, mgmtRole: string | null): boolean {
  verify.mockReturnValue({ sub: 'x', role: adminRole, ...(mgmtRole ? { mgmt_role: mgmtRole } : {}) });
  // Minimal Express doubles: the gate reads only req.headers / req.ip and calls res.status().json(); typing the full
  // Request/Response interfaces here would add nothing the gate looks at.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const req: any = { headers: { authorization: 'Bearer t' }, ip: '127.0.0.1' };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const res: any = { status() { return this; }, json() { return this; } };
  const next = jest.fn();
  requireFullAdmin(req, res, next);
  return next.mock.calls.length === 1;
}

function identity(adminRole: string, mgmtRole: string | null, extras: readonly string[], portal: boolean): Omit<Identity, 'origins'> {
  const ex = [...extras].sort();
  const id = mgmtRole ? `mgmt:${mgmtRole}${ex.length ? '+' + ex.join('+') : ''}` : `legacy:${adminRole}${portal ? ':portal' : ''}`;
  const sections = [...adminAllowedSections({ role: adminRole, mgmt_role: mgmtRole ?? undefined, mgmt_extra_sections: ex })].sort();
  return { id, adminRole, mgmtRole, extras: ex, hasPortalAccount: portal, sections,
    isFullAdmin: passesFullAdmin(adminRole, mgmtRole), isScopedRep: adminRole === 'sales' && !mgmtRole };
}

function buildIdentities(): Identity[] {
  const rows = new Map<string, Identity>();
  const add = (row: Omit<Identity, 'origins'>, origin: string) => {
    const seen = rows.get(row.id);
    if (seen) { if (!seen.origins.includes(origin)) seen.origins.push(origin); return; }
    rows.set(row.id, { ...row, origins: [origin] });
  };
  const bridgeRole = (r: string) => (r === 'owner' ? 'super_admin' : 'admin');
  for (const r of MGMT_ROLES) add(identity(bridgeRole(r), r, [], true), 'role-default');
  for (const [r, ex] of PRODUCTION_COMBOS) add(identity(bridgeRole(r), r, ex, true), 'production');
  for (const role of ['super_admin', 'admin']) {
    add(identity(role, null, [], false), 'legacy');
    add(identity(role, null, [], true), 'legacy');
  }
  add(identity('sales', null, [], false), 'legacy');
  return [...rows.values()];
}

const built = buildIdentities();

if (process.env.WRITE_ACCESS_IDENTITIES === '1') {
  fs.writeFileSync(FIXTURE, JSON.stringify({
    note: 'Generated by backend/src/services/access/__tests__/accessIdentities.test.ts from adminAllowedSections. Do not edit by hand.',
    identities: built,
  }, null, 1) + '\n');
}

const fixture: { identities: Identity[] } = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));

describe('accessIdentities.json agrees with the backend', () => {
  it('has exactly the identities the backend defines today, in the same order', () => {
    expect(fixture.identities.map((r) => r.id)).toEqual(built.map((r) => r.id));
  });

  it.each(built.map((r) => [r.id, r] as const))('%s: sections, full-admin and scoped-rep flags match', (id, row) => {
    const got = fixture.identities.find((r) => r.id === id);
    expect(got).toEqual(row);
  });

  it('covers every mgmt role, every production combination and the three legacy logins', () => {
    const ids = new Set(fixture.identities.map((r) => r.id));
    for (const r of MGMT_ROLES) expect(ids.has(`mgmt:${r}`)).toBe(true);
    expect(fixture.identities.filter((r) => r.origins.includes('production'))).toHaveLength(PRODUCTION_COMBOS.length);
    for (const id of ['legacy:super_admin', 'legacy:admin', 'legacy:admin:portal', 'legacy:sales']) expect(ids.has(id)).toBe(true);
  });

  it('gives sales only leads and marks it as the one scoped rep', () => {
    const sales = fixture.identities.find((r) => r.id === 'legacy:sales');
    expect(sales?.sections).toEqual(['leads']);
    expect(fixture.identities.filter((r) => r.isScopedRep).map((r) => r.id)).toEqual(['legacy:sales']);
  });

  it('treats only owner, mgmt admin and the legacy admins as full admins', () => {
    expect(fixture.identities.filter((r) => r.isFullAdmin).map((r) => r.id).sort()).toEqual(
      ['legacy:admin', 'legacy:admin:portal', 'legacy:super_admin', 'legacy:super_admin:portal', 'mgmt:admin', 'mgmt:owner']);
  });
});
