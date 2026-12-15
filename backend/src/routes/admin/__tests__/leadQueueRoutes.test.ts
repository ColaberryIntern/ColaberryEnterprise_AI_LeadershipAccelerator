/**
 * Change request 6f942dff: the read-only promise of the `lead_queue` key, end to end through the
 * real section gate and the real requireSection, with only the database models faked.
 */
jest.mock('../../../models', () => ({
  LeadRecommendation: { findAll: jest.fn(), findAndCountAll: jest.fn() },
  Campaign: { findAll: jest.fn() },
  ICPProfile: { findAll: jest.fn() },
}));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mgmtSectionGate, pathToSection } from '../../../middlewares/mgmtSectionGate';
import { MGMT_ROLES, roleCanAccessSection } from '../../../services/access/mgmtRoles';
import { Campaign, ICPProfile, LeadRecommendation } from '../../../models';
import router, { LEAD_QUEUE_PATH } from '../leadQueueRoutes';

const CAMPAIGN = '11111111-2222-4333-8444-555555555555';
const recs = LeadRecommendation as unknown as { findAll: jest.Mock; findAndCountAll: jest.Mock };
const as = (claims: object) => ({ Authorization: `Bearer ${jwt.sign({ sub: 'u1', email: 'x@example.test', role: 'admin', ...claims }, env.jwtSecret)}` });
const BUILDER = { mgmt_role: 'revenue', mgmt_extra_sections: ['agents', 'lead_queue'] };

const app = express();
app.use(mgmtSectionGate);
app.use(router);

beforeEach(() => {
  recs.findAll.mockResolvedValue([{ campaign_id: CAMPAIGN, pending: '1' }]);
  recs.findAndCountAll.mockResolvedValue({ count: 26, rows: [{
    id: 'r1', icp_profile_id: 'p1', program_fit_score: 70, reasoning: 'Senior title.', created_at: new Date('2026-07-10T05:00:00Z'),
    lead_data: { name: 'Pat Example', title: 'CIO', company: 'Acme', industry: 'retail', employee_count: 900,
      email: 'pat@example.test', phone: '+15550001111', apollo_id: 'apollo-secret', linkedin_url: 'javascript:alert(1)' },
  }] });
  (Campaign as unknown as { findAll: jest.Mock }).findAll.mockResolvedValue([{ get: (k: string) => ({ id: CAMPAIGN, name: 'Cold Outbound', status: 'completed' } as Record<string, string>)[k] }]);
  (ICPProfile as unknown as { findAll: jest.Mock }).findAll.mockResolvedValue([{ id: 'p1', industries: ['retail'] }]);
});
afterEach(() => jest.resetAllMocks());

describe('GET /api/admin/lead-queue', () => {
  it('exposes exactly one route, and it is a GET', () => {
    const routes = (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack.filter((l) => l.route);
    expect(routes.map((l) => [l.route!.path, Object.keys(l.route!.methods)])).toEqual([[LEAD_QUEUE_PATH, ['get']]]);
  });

  it('gives a holder the queue without email, phone, Apollo id or an unsafe link', async () => {
    const res = await request(app).get(LEAD_QUEUE_PATH).set(as(BUILDER));
    expect(res.status).toBe(200);
    expect(res.body.campaigns).toEqual([{ id: CAMPAIGN, name: 'Cold Outbound', status: 'completed', pending: 1 }]);
    expect(res.body.items[0]).toMatchObject({ name: 'Pat Example', employee_count: 900, app_score: 70, target_industries: ['retail'], linkedin_url: null });
    expect(res.body).toMatchObject({ total: 26, page: 1, total_pages: 2 });
    expect(JSON.stringify(res.body)).not.toMatch(/pat@example|5550001111|apollo-secret|javascript:/);
  });

  it('only ever asks for pending rows, filtered and paged', async () => {
    await request(app).get(`${LEAD_QUEUE_PATH}?campaign_id=${CAMPAIGN}&page=2`).set(as(BUILDER));
    expect(recs.findAndCountAll).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'pending', campaign_id: CAMPAIGN }, limit: 25, offset: 25 }));
  });

  it('refuses no token, and the same role without the extra section', async () => {
    expect((await request(app).get(LEAD_QUEUE_PATH)).status).toBe(401);
    expect((await request(app).get(LEAD_QUEUE_PATH).set(as({ mgmt_role: 'revenue' }))).status).toBe(403);
    expect(recs.findAndCountAll).not.toHaveBeenCalled();
  });

  it('gives no scoped role the section, and does not open the approve, reject or campaign routes', () => {
    expect(MGMT_ROLES.filter((r) => roleCanAccessSection(r, 'lead_queue'))).toEqual(['owner', 'admin']);
    expect(pathToSection(LEAD_QUEUE_PATH)).toBe('lead_queue');
    for (const p of ['/api/admin/lead-recommendations/r1/approve', '/api/admin/lead-recommendations/bulk-approve', '/api/admin/campaigns']) {
      expect(pathToSection(p)).not.toBe('lead_queue');
    }
  });

  it.each(['campaign_id=not-a-uuid', 'page=0', 'per_page=101', "campaign_id=' OR 1=1"])('rejects %s with 400', async (qs) => {
    expect((await request(app).get(`${LEAD_QUEUE_PATH}?${qs}`).set(as(BUILDER))).status).toBe(400);
  });

  it('handles an empty queue', async () => {
    recs.findAll.mockResolvedValue([]);
    recs.findAndCountAll.mockResolvedValue({ count: 0, rows: [] });
    const res = await request(app).get(LEAD_QUEUE_PATH).set(as(BUILDER));
    expect(res.body).toEqual({ campaigns: [], items: [], total: 0, page: 1, total_pages: 0 });
  });

  it('answers 500 without leaking the database error', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    recs.findAndCountAll.mockRejectedValue(new Error('relation secret_table'));
    const res = await request(app).get(LEAD_QUEUE_PATH).set(as(BUILDER));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret_table');
    expect(String(log.mock.calls[0][0])).toContain('lead_queue_view_failed');
    log.mockRestore();
  });
});
