/**
 * Stop-guard R3 (D7, D8, recommended rules 1 and 5) for the OpenClaw admin routes.
 *
 * Automated (AI-written text sent by a bot, or a person approving an automatic send):
 * approve, flush-all, post-via-browser, authority publish -> 409 while stopped or unreadable,
 * BEFORE any read or write. A block thrown partway maps to 409, never 500, never "posted".
 * A person's own post (mark-posted, LinkedIn complete) keeps working with the flag ON.
 */
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../../../config/env', () => ({ env: { jwtSecret: 'test-secret', nodeEnv: 'test' } }));
const mockStrict = jest.fn();
jest.mock('../../../services/launchSafety', () => ({
  isKillSwitchActive: jest.fn(async () => false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn(async () => []) } }));

const mk = () => ({ findByPk: jest.fn(), create: jest.fn(), update: jest.fn(), findAll: jest.fn(), findOne: jest.fn(), count: jest.fn() });
jest.mock('../../../models', () => ({
  OpenclawSignal: mk(), OpenclawTask: mk(), OpenclawSession: mk(), OpenclawResponse: mk(), OpenclawLearning: mk(),
  AiAgent: mk(), AiAgentActivityLog: mk(), AuthorityContent: mk(), EngagementEvent: mk(), ResponseQueue: mk(),
  LinkedInActionQueue: mk(), Lead: mk(), OpenclawConversation: mk(), RevenueOpportunity: mk(),
}));
jest.mock('../../../services/agents/openclaw/openclawFacebookService', () => ({}));
jest.mock('../../../services/agents/openclaw/openclawRedditService', () => ({}));
jest.mock('../../../services/agents/openclaw/openclawBrowserPostingService', () => ({ hasBrowserSupport: jest.fn(() => true), postViaBrowser: jest.fn() }));
jest.mock('../../../services/agents/openclaw/openclawPlatformPostingService', () => ({ publishArticleToDevTo: jest.fn(), publishArticleToHashnode: jest.fn() }));

import openclawRoutes from '../openclawRoutes';
import { sequelize } from '../../../config/database';
import { OpenclawResponse, OpenclawTask, OpenclawSignal, AuthorityContent, ResponseQueue, LinkedInActionQueue } from '../../../models';
import { postViaBrowser } from '../../../services/agents/openclaw/openclawBrowserPostingService';
import { publishArticleToDevTo } from '../../../services/agents/openclaw/openclawPlatformPostingService';
import { AutomatedSendBlockedError } from '../../../services/automatedSendStop';

const token = () => jwt.sign({ sub: 'admin-1', email: 'admin@example.com', role: 'admin' }, 'test-secret');
const app = () => { const a = express(); a.use(express.json()); a.use(openclawRoutes); return a; };
const B = '/api/admin/openclaw';
const ID = '11111111-1111-4111-8111-111111111111';
const post = (path: string, body: object = {}) => request(app()).post(`${B}${path}`).set('Authorization', `Bearer ${token()}`).send(body);
const rowOf = (v: Record<string, unknown>) => { const r: any = { ...v }; r.update = jest.fn(async (p: object) => Object.assign(r, p)); return r; };

const AUTOMATED = ['/responses/ID/approve', '/responses/flush-all', '/responses/ID/post-via-browser', '/authority-content/ID/publish'];

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  jest.clearAllMocks();
  mockStrict.mockReset();
  spies = (['warn', 'error', 'log'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

function expectNothingTouched() {
  expect(OpenclawResponse.findByPk).not.toHaveBeenCalled();
  expect(AuthorityContent.findByPk).not.toHaveBeenCalled();
  expect(OpenclawTask.create).not.toHaveBeenCalled();
  expect(sequelize.query).not.toHaveBeenCalled();
  expect(postViaBrowser).not.toHaveBeenCalled();
  expect(publishArticleToDevTo).not.toHaveBeenCalled();
}

describe.each([
  ['flag on', () => mockStrict.mockResolvedValue(true), 'flag_on'],
  ['flag unreadable', () => mockStrict.mockRejectedValue(new Error('db down')), 'unreadable'],
])('%s', (_name, arrange, reason) => {
  it.each(AUTOMATED)('POST %s -> 409 blocked before any read or write', async (path) => {
    arrange();
    const res = await post(path.replace('ID', ID));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ blocked: true, reason });
    expectNothingTouched();
  });
});

describe("a person's own post keeps working with the flag ON", () => {
  beforeEach(() => mockStrict.mockResolvedValue(true));

  it('/responses/:id/mark-posted', async () => {
    const r = rowOf({ id: ID, post_status: 'ready_to_post', signal_id: null });
    (OpenclawResponse.findByPk as jest.Mock).mockResolvedValue(r);
    const res = await post(`/responses/${ID}/mark-posted`, { post_url: 'https://example.com/p/1' });
    expect(res.status).toBe(200);
    expect(r.post_status).toBe('posted');
  });

  it('/authority-content/:id/mark-posted', async () => {
    const r = rowOf({ id: ID, status: 'approved' });
    (AuthorityContent.findByPk as jest.Mock).mockResolvedValue(r);
    expect((await post(`/authority-content/${ID}/mark-posted`, { post_url: 'https://example.com/a' })).status).toBe(200);
    expect(r.post_url).toBe('https://example.com/a');
  });

  it('/response-queue/:id/mark-posted', async () => {
    const r = rowOf({ id: ID, status: 'approved' });
    (ResponseQueue.findByPk as jest.Mock).mockResolvedValue(r);
    expect((await post(`/response-queue/${ID}/mark-posted`, { post_url: 'https://example.com/q' })).status).toBe(200);
    expect(r.status).toBe('posted');
  });

  it('/linkedin-actions/:id/complete', async () => {
    const r = rowOf({ id: ID, status: 'pending' });
    (LinkedInActionQueue.findByPk as jest.Mock).mockResolvedValue(r);
    expect((await post(`/linkedin-actions/${ID}/complete`)).status).toBe(200);
    expect(r.status).toBe('completed');
  });
});

describe('flag turns on after the route guard (a block thrown partway)', () => {
  beforeEach(() => mockStrict.mockResolvedValue(false));

  it('post-via-browser -> 409, never 500, never posted', async () => {
    const r = rowOf({ id: ID, post_status: 'approved', platform: 'devto', content: 'x', signal_id: 's1' });
    (OpenclawResponse.findByPk as jest.Mock).mockResolvedValue(r);
    (OpenclawSignal.findByPk as jest.Mock).mockResolvedValue(rowOf({ id: 's1', source_url: 'https://dev.to/a/b' }));
    (postViaBrowser as jest.Mock).mockRejectedValue(new AutomatedSendBlockedError('social:devto:before_submit', 'flag_on'));
    const res = await post(`/responses/${ID}/post-via-browser`);
    expect(res.status).toBe(409);
    expect(res.body.blocked).toBe(true);
    expect(r.update).not.toHaveBeenCalled();
  });

  it('authority publish -> 409, never 500, never posted', async () => {
    const r = rowOf({ id: ID, status: 'approved', platform: 'devto', title: 'T', content: 'c' });
    (AuthorityContent.findByPk as jest.Mock).mockResolvedValue(r);
    (publishArticleToDevTo as jest.Mock).mockRejectedValue(new AutomatedSendBlockedError('social:devto_article:before_submit', 'unreadable'));
    const res = await post(`/authority-content/${ID}/publish`);
    expect(res.status).toBe(409);
    expect(r.update).not.toHaveBeenCalled();
  });
});

describe('D7 release: after the stop a person re-approves a held (pending_review) post', () => {
  it('approve on pending_review -> 200, approved, a new post task', async () => {
    mockStrict.mockResolvedValue(false);
    const r = rowOf({ id: ID, post_status: 'pending_review', signal_id: 's1' });
    (OpenclawResponse.findByPk as jest.Mock).mockResolvedValue(r);
    const res = await post(`/responses/${ID}/approve`);
    expect(res.status).toBe(200);
    expect(r.post_status).toBe('approved');
    expect(OpenclawTask.create).toHaveBeenCalledWith(expect.objectContaining({ task_type: 'post_response', status: 'pending' }));
  });
});
