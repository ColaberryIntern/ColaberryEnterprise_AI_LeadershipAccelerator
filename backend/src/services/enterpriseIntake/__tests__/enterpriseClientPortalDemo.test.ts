/**
 * W40: the client sees their own Command Center and demo, and only their own.
 *
 * Two layers: the service (which intake, what words) and the route as mounted (session first,
 * then the org the session manages, never a parameter).
 */
const mockFindOne = jest.fn();
const mockView = jest.fn();
jest.mock('../../../models/EnterpriseIntake', () => ({ __esModule: true, default: { findOne: (...a: any[]) => mockFindOne(...a) } }));
jest.mock('../enterpriseIntakeDemo', () => ({ clientDemoView: (...a: any[]) => mockView(...a) }));
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockOrgFindByPk = jest.fn();
jest.mock('../../../models', () => ({
  Organization: { findOne: (...a: any[]) => mockOrgFindOne(...a), findByPk: (...a: any[]) => mockOrgFindByPk(...a) },
  OrgMember: { findOne: (...a: any[]) => mockMemberFindOne(...a) },
}));

import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { clientDemoForOrg, PORTAL_WORDS } from '../enterpriseClientPortalDemo';
import { requireOrgManager } from '../../../middlewares/orgAuth';

const view = (state: string, over: Record<string, any> = {}) =>
  ({ state, message: 'admin words: It will not be tried again automatically.', commandCenterUrl: null, demoUrl: null, productDemoUrl: null, walkthroughVideoUrl: null, linkExpiresAt: null, ...over });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('clientDemoForOrg', () => {
  it('looks only at intakes linked to this org, newest first', async () => {
    mockFindOne.mockResolvedValue(null);
    await clientDemoForOrg('org-A');
    expect(mockFindOne).toHaveBeenCalledWith({ where: { org_id: 'org-A' }, order: [['created_at', 'DESC']] });
  });

  it('no intake: none, nothing to show', async () => {
    mockFindOne.mockResolvedValue(null);
    expect(await clientDemoForOrg('org-A')).toEqual({ state: 'none', message: '', commandCenterUrl: null, demoUrl: null, videoUrl: null, linkExpiresAt: null });
  });

  it('ready: the demo link only (the Command Center stays admin-only) and when it stops working', async () => {
    mockFindOne.mockResolvedValue({ id: 'i-1' });
    mockView.mockResolvedValue(view('ready', { commandCenterUrl: 'https://x/cc/', demoUrl: 'https://x/cc/demo/', linkExpiresAt: '2026-11-30T08:00:00Z' }));
    expect(await clientDemoForOrg('org-A')).toEqual({
      state: 'ready', message: PORTAL_WORDS.ready, commandCenterUrl: null, demoUrl: 'https://x/cc/demo/', videoUrl: null, linkExpiresAt: '2026-11-30T08:00:00Z',
    });
  });

  it('ready with a product demo: "Open my demo" opens the presentation, not the operating demo (2026-12-11)', async () => {
    mockFindOne.mockResolvedValue({ id: 'i-1' });
    mockView.mockResolvedValue(view('ready', {
      commandCenterUrl: 'https://x/cc/', demoUrl: 'https://x/cc/demo/', productDemoUrl: 'https://x/cc/product-demo/', linkExpiresAt: 'T',
    }));
    expect(await clientDemoForOrg('org-A')).toEqual({
      state: 'ready', message: PORTAL_WORDS.ready, commandCenterUrl: null, demoUrl: 'https://x/cc/product-demo/', videoUrl: null, linkExpiresAt: 'T',
    });
  });

  it('ready with a walkthrough: the Watch button gets its link beside the Open one (2026-12-14)', async () => {
    mockFindOne.mockResolvedValue({ id: 'i-1' });
    mockView.mockResolvedValue(view('ready', {
      commandCenterUrl: 'https://x/cc/',
      demoUrl: 'https://x/cc/demo/',
      productDemoUrl: 'https://x/cc/product-demo/',
      walkthroughVideoUrl: 'https://x/cc/walkthrough/',
      linkExpiresAt: 'T',
    }));
    expect(await clientDemoForOrg('org-A')).toEqual({
      state: 'ready', message: PORTAL_WORDS.ready, commandCenterUrl: null,
      demoUrl: 'https://x/cc/product-demo/', videoUrl: 'https://x/cc/walkthrough/', linkExpiresAt: 'T',
    });
  });

  it.each([[true, 'https://x/cc/'], [false, null], [null, null], [undefined, null], ['true', null]])(
    'client_sees_command_center = %p answers commandCenterUrl %p (2026-12-29)', async (flag, url) => {
      mockFindOne.mockResolvedValue({ id: 'i-1', client_sees_command_center: flag });
      mockView.mockResolvedValue(view('ready', { commandCenterUrl: 'https://x/cc/', demoUrl: 'https://x/cc/demo/', linkExpiresAt: 'T' }));
      const out = await clientDemoForOrg('org-A');
      expect(out).toMatchObject({ state: 'ready', commandCenterUrl: url, demoUrl: 'https://x/cc/demo/' });
    });

  it('the switch never opens a link before the demo is ready', async () => {
    mockFindOne.mockResolvedValue({ id: 'i-1', client_sees_command_center: true });
    mockView.mockResolvedValue(view('building', { commandCenterUrl: 'https://x/cc/' }));
    expect((await clientDemoForOrg('org-A')).commandCenterUrl).toBeNull();
  });

  it('a build with no walkthrough answers videoUrl null, so no Watch button is drawn', async () => {
    mockFindOne.mockResolvedValue({ id: 'i-1' });
    mockView.mockResolvedValue(view('ready', { commandCenterUrl: 'https://x/cc/', demoUrl: 'https://x/cc/demo/', linkExpiresAt: 'T' }));
    expect((await clientDemoForOrg('org-A')).videoUrl).toBeNull();
  });

  it('a build with a Command Center but no demo is still "building" to the client, with no links', async () => {
    mockFindOne.mockResolvedValue({ id: 'i-1' });
    mockView.mockResolvedValue(view('ready', { commandCenterUrl: 'https://x/cc/', demoUrl: null, linkExpiresAt: 'T' }));
    expect(await clientDemoForOrg('org-A')).toEqual({ state: 'building', message: PORTAL_WORDS.building, commandCenterUrl: null, demoUrl: null, videoUrl: null, linkExpiresAt: null });
  });

  it('client words never mention the Command Center', () => {
    for (const w of Object.values(PORTAL_WORDS)) expect(w).not.toMatch(/command center/i);
  });

  it.each([
    ['no_interview', 'waiting'],
    ['waiting', 'building'],
    ['planning', 'building'],
    ['building', 'building'],
    ['refused', 'unavailable'],
    ['failed', 'unavailable'],
    ['unknown', 'unavailable'],
  ])('%s is told as %s, in client words, with no links', async (adminState, portalState) => {
    mockFindOne.mockResolvedValue({ id: 'i-1' });
    mockView.mockResolvedValue(view(adminState, { commandCenterUrl: 'https://leak/' }));
    const out = await clientDemoForOrg('org-A');
    expect(out.state).toBe(portalState);
    expect(out.commandCenterUrl).toBeNull();
    expect(out.message).not.toContain('admin words');
  });

  it('a lookup failure answers unavailable and logs its class, never throws', async () => {
    mockFindOne.mockRejectedValue(Object.assign(new Error('db'), { name: 'ConnectionError' }));
    expect((await clientDemoForOrg('org-A')).state).toBe('unavailable');
    expect(String((console.error as jest.Mock).mock.calls[0][0])).toContain('ConnectionError');
  });
});

describe('GET /api/portal/org/client-demo as mounted', () => {
  // The real manager guard and the real handler; the session is set by a stand-in for requireParticipant.
  const app = express();
  app.use((req, _res, next) => { const sub = req.header('x-test-enrollment'); if (sub) (req as any).participant = { sub }; next(); });
  app.get('/api/portal/org/client-demo', (req, res, next) => ((req as any).participant ? next() : res.status(401).json({ error: 'auth' })), requireOrgManager, async (req, res, next) => {
    const { handleOrgClientDemo } = await import('../../../controllers/orgController');
    return handleOrgClientDemo(req, res, next);
  });

  it('401 with no session', async () => {
    expect((await request(app).get('/api/portal/org/client-demo')).status).toBe(401);
  });

  it('403 for a signed-in person who manages no organization', async () => {
    mockOrgFindOne.mockResolvedValue(null);
    mockMemberFindOne.mockResolvedValue(null);
    expect((await request(app).get('/api/portal/org/client-demo').set('x-test-enrollment', 'enr-x')).status).toBe(403);
  });

  it('a manager gets their own org only, uncached', async () => {
    mockOrgFindOne.mockResolvedValue({ id: 'org-mine' });
    mockFindOne.mockResolvedValue(null);
    const res = await request(app).get('/api/portal/org/client-demo').set('x-test-enrollment', 'enr-1');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(mockFindOne.mock.calls[0][0].where).toEqual({ org_id: 'org-mine' });
  });

  it('the real route is behind both guards', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../routes/participantRoutes.ts'), 'utf8');
    expect(src).toContain("router.get('/api/portal/org/client-demo', requireParticipant, requireOrgManager, handleOrgClientDemo);");
  });
});
