/**
 * AN3.1: the row-to-gate table. For every identity (legacy admins, every management role, a few extra-section grants,
 * a mentor) and every Needs you row, the REAL middleware chain of the row's list API (mgmtSectionGate, then the list
 * route's own guard, both imported, never re-implemented) must agree with needsYouService.rowVisible. If a list route's
 * guard changes, the second block (which reads the route files) fails first.
 */
import fs from 'fs';
import path from 'path';
import express, { type RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { requireAdmin, requireSection, type AuthPayload } from '../../../middlewares/authMiddleware';
import { requireCareerReviewer } from '../../../middlewares/requireCareerReviewer';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { MGMT_ROLES } from '../../access/mgmtRoles';
import { NEEDS_YOU_ROWS, type NeedsYouRowDef } from '../needsYouRows';
import { rowVisible } from '../needsYouService';

type Claims = Partial<AuthPayload> & { enrollment_id?: string };
const IDENTITIES: Array<[string, Claims]> = [
  ['legacy admin', { role: 'admin' }],
  ['legacy super_admin', { role: 'super_admin' }],
  ...MGMT_ROLES.map((r): [string, Claims] => [`mgmt ${r}`, { role: 'admin', mgmt_role: r }]),
  ['support + placement', { role: 'admin', mgmt_role: 'support', mgmt_extra_sections: ['placement'] as AuthPayload['mgmt_extra_sections'] }],
  ['support + inbox_content', { role: 'admin', mgmt_role: 'support', mgmt_extra_sections: ['inbox_content'] as AuthPayload['mgmt_extra_sections'] }],
  ['support + gov_contracts', { role: 'admin', mgmt_role: 'support', mgmt_extra_sections: ['gov_contracts'] as AuthPayload['mgmt_extra_sections'] }],
  ['mentor with an enrollment', { role: 'admin', mgmt_role: 'mentor', enrollment_id: '11111111-1111-4111-8111-111111111111' }],
];

const guardOf = (row: NeedsYouRowDef): RequestHandler[] =>
  row.guard.kind === 'admin' ? [requireAdmin]
    : row.guard.kind === 'section' ? [requireSection(row.guard.section)]
      : [requireCareerReviewer];

function appFor(row: NeedsYouRowDef) {
  const app = express();
  app.use(mgmtSectionGate);
  app.get(row.apiPath, ...guardOf(row), (_req, res) => { res.json({ ok: true }); });
  return app;
}

beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('each Needs you row is visible exactly when the caller could open its list API', () => {
  for (const row of NEEDS_YOU_ROWS) {
    it.each(IDENTITIES)(`${row.key}: %s`, async (_name, claims) => {
      const payload = { sub: 'u1', email: 'x@example.test', ...claims } as AuthPayload;
      const res = await request(appFor(row)).get(row.apiPath).set('Authorization', `Bearer ${jwt.sign(payload, env.jwtSecret)}`);
      expect(rowVisible(row, payload)).toBe(res.status === 200);
    });
  }

  it('the table is not trivially all-or-nothing: an owner sees every row, a support login sees none of them', () => {
    const owner = { sub: 'o', email: 'o@example.test', role: 'admin', mgmt_role: 'owner' } as AuthPayload;
    const support = { sub: 's', email: 's@example.test', role: 'admin', mgmt_role: 'support' } as AuthPayload;
    expect(NEEDS_YOU_ROWS.filter((r) => rowVisible(r, owner))).toHaveLength(NEEDS_YOU_ROWS.length);
    expect(NEEDS_YOU_ROWS.filter((r) => rowVisible(r, support)).map((r) => r.key)).toEqual([]);
  });
});

describe('the guard each row declares is the guard its list route really uses', () => {
  const src = (f: string) => fs.readFileSync(path.resolve(__dirname, '../../../routes/admin', f), 'utf8');
  it.each([
    ['maya_outbound', 'mayaOutboundRoutes.ts', /'\/api\/admin\/maya\/outbound',\s*requireAdmin\b/],
    ['admissions_approvals', 'admissionsOpsApprovalsRoutes.ts', /'\/api\/admin\/admissions-ops\/approvals', requireSection\('admissions_ops'\)/],
    ['lead_queue', 'leadQueueRoutes.ts', /router\.get\(LEAD_QUEUE_PATH, requireSection\('lead_queue'\)/],
    ['portfolio_reviews', 'careerReviewRoutes.ts', /'\/api\/admin\/career\/review-queue', requireCareerReviewer\b/],
    ['content_queue', 'contentQueueRoutes.ts', /'\/api\/admin\/content-queue', requireAdmin\b/],
    ['placement_reviews', 'careerDeskRoutes.ts', /const gate = requireSection\('placement'\)/],
    ['gov_waiting', 'govSharathSectionRoutes.ts', /requireSection\('gov_contracts'\)/],
  ])('%s (%s)', (key, file, guard) => {
    expect(NEEDS_YOU_ROWS.find((r) => r.key === key)).toBeDefined();
    expect(src(file)).toMatch(guard);
  });
});
