/**
 * EI1.2: SYNAPSE E-Intake routes. Only Ali (not Kes, not any approver, not an intern); no signed link in the list
 * or the file; links only on the POST, never logged; reads only.
 */
const mockFindAll = jest.fn();
const mockFindByPk = jest.fn();
const mockFile = jest.fn();
const mockText = jest.fn();
const mockDemo = jest.fn();
const mockFeed = jest.fn();
const mockFlags = jest.fn();
jest.mock('../../services/enterpriseIntake/intakeProgressFlags', () => ({
  NO_FLAGS: { noUpdateSince: null, updatesPaused: false }, intakeProgressFlags: (...a: any[]) => mockFlags(...a),
}));
jest.mock('../../services/enterpriseIntake/intakeBcFeed', () => ({ intakeBcFeed: () => ({ feed: (...a: any[]) => mockFeed(...a) }) }));
jest.mock('../../models/EnterpriseIntake', () => ({ __esModule: true, default: { findAll: (...a: any[]) => mockFindAll(...a), findByPk: (...a: any[]) => mockFindByPk(...a) } }));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeSync', () => ({ stageOf: () => 'Interviewed' }));
jest.mock('../../services/enterpriseIntake/enterpriseClientFile', () => ({
  ...jest.requireActual('../../services/enterpriseIntake/enterpriseClientFile'),
  clientFileFor: (...a: any[]) => mockFile(...a),
}));
jest.mock('../../services/enterpriseIntake/enterpriseClientFileText', () => ({
  ...jest.requireActual('../../services/enterpriseIntake/enterpriseClientFileText'),
  renderClientFileText: (...a: any[]) => mockText(...a),
}));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeDemo', () => ({ clientDemoView: (...a: any[]) => mockDemo(...a) }));
jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ frontendUrl: 'https://enterprise.colaberry.ai', enterpriseIntakeBcProjectId: '49670056' }));

import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import routes from '../board/boardEIntakeRoutes';
import { eIntakeViewers } from '../board/boardRouteKit';

const ID = '11111111-2222-4333-8444-555555555555';
const app = express();
app.use(express.json());
// Stand-in for requireBoard: the signed-in board person (the real router mounts these routes after requireBoard; asserted below).
app.use((req, res, next) => {
  const email = req.header('x-board-email');
  if (!email) { res.status(401).json({ error: 'Sign in' }); return; }
  (req as any).board = { email, isApprover: email !== 'intern@gmail.com', govTeam: false, agentDomains: [], sessionId: 's' };
  next();
});
app.use(routes);

const ROW = {
  id: ID, company: 'Middlesex Glass', full_name: 'Jamie Morse', role: 'Controller', createdAt: new Date('2026-12-04T15:10:00Z'),
  interviewed_at: new Date('2026-12-04T15:20:00Z'), understanding_id: 'u-1', demo_started_at: new Date('2026-12-04T15:26:00Z'), demo_reason: null,
  bc_todolist_id: '9001', department: 'Finance', people_count: 4, hours_per_week: '6.5', updatedAt: new Date('2026-12-08T16:00:00Z'),
};
const OLDER = { ...ROW, id: '22222222-2222-4333-8444-555555555555', company: 'Northwind Millwork Test', createdAt: new Date('2026-12-04T14:00:00Z'), interviewed_at: null, understanding_id: null, demo_started_at: null,
  bc_todolist_id: null, department: '', people_count: null, hours_per_week: null, updatedAt: null };
const READY = { state: 'ready', message: 'ready', commandCenterUrl: 'https://enterprise.colaberry.ai/cc/x?token=SIGNED', demoUrl: 'https://enterprise.colaberry.ai/cc/x/demo?token=SIGNED', linkExpiresAt: '2026-12-05T03:00:00Z' };
const get = (p: string, email?: string) => { const r = request(app).get(p); return email ? r.set('x-board-email', email) : r; };
const post = (p: string, email?: string) => { const r = request(app).post(p); return email ? r.set('x-board-email', email) : r; };

let logSpy: jest.SpyInstance;
let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.E_INTAKE_VIEWERS;
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockFindAll.mockResolvedValue([ROW, OLDER]);
  mockFindByPk.mockResolvedValue(ROW);
  mockFile.mockResolvedValue({ base: { company: 'Middlesex Glass' }, urls: { enterprise: `https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}` } });
  mockText.mockReturnValue('# Middlesex Glass: Enterprise customer file');
  mockDemo.mockResolvedValue(READY);
  mockFeed.mockResolvedValue({ items: [{ kind: 'comment', id: '1', at: '2026-12-08T15:00:00.000Z', who: 'Ali', text: 'Call booked' }] });
  mockFlags.mockResolvedValue(new Map());
});

describe('who may use E-Intake', () => {
  const paths: Array<[string, (e?: string) => request.Test]> = [
    ['GET list', (e) => get('/api/board/e-intake', e)],
    ['GET file', (e) => get(`/api/board/e-intake/${ID}`, e)],
    ['POST links', (e) => post(`/api/board/e-intake/${ID}/links`, e)],
  ];
  it.each(paths)('%s: Ali 200', async (_n, call) => { expect((await call('ali@colaberry.com')).status).toBe(200); });
  it.each(paths)('%s: Kes (an approver) 403', async (_n, call) => {
    const res = await call('kes@colaberry.com');
    expect(res.status).toBe(403);
    expect(res.body.error_class).toBe('NotAnEIntakeViewer');
  });
  it.each(paths)('%s: an intern 403 and nothing is read', async (_n, call) => {
    expect((await call('intern@gmail.com')).status).toBe(403);
    expect(mockFindAll).not.toHaveBeenCalled();
    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockDemo).not.toHaveBeenCalled();
  });
  it.each(paths)('%s: no sign-in 401', async (_n, call) => { expect((await call()).status).toBe(401); });

  it('boundary: E_INTAKE_VIEWERS is trimmed and case-insensitive; empty falls back to Ali', async () => {
    expect(eIntakeViewers(' Ali@Colaberry.com , ram@colaberry.com ')).toEqual(['ali@colaberry.com', 'ram@colaberry.com']);
    expect(eIntakeViewers('')).toEqual(['ali@colaberry.com']);
    expect(eIntakeViewers(' , ')).toEqual(['ali@colaberry.com']);
    process.env.E_INTAKE_VIEWERS = 'ram@colaberry.com';
    expect((await get('/api/board/e-intake', 'ali@colaberry.com')).status).toBe(403);
    expect((await get('/api/board/e-intake', 'RAM@colaberry.com ')).status).toBe(200);
  });

  it('the real board router mounts these routes after its sign-in guard', () => {
    const src = fs.readFileSync(path.join(__dirname, '../boardRoutes.ts'), 'utf8');
    const guard = src.indexOf("router.use('/api/board', whenReady, requireBoard);");
    const mount = src.indexOf('router.use(eIntakeRoutes);');
    expect(guard).toBeGreaterThan(0);
    expect(mount).toBeGreaterThan(guard);
    const errorHandler = src.indexOf("router.use('/api/board', (err: unknown");
    expect(mount).toBeLessThan(errorHandler);
  });
});

describe('the list', () => {
  it('newest first, the fields, build state from stored columns, the Basecamp list link and no signed link', async () => {
    const res = await get('/api/board/e-intake', 'ali@colaberry.com');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.intakes.map((x: any) => x.company)).toEqual(['Middlesex Glass', 'Northwind Millwork Test']);
    expect(res.body.intakes[0]).toEqual({ id: ID, company: 'Middlesex Glass', contact: 'Jamie Morse', role: 'Controller', stage: 'Interviewed',
      buildState: 'started', lastActivity: '2026-12-04T15:26:00.000Z', createdAt: '2026-12-04T15:10:00.000Z',
      basecampUrl: 'https://3.basecamp.com/3945211/buckets/49670056/todolists/9001', department: 'Finance', peopleCount: 4, hoursPerYear: 338, updatedAt: '2026-12-08T16:00:00.000Z',
      noUpdateSince: null, updatesPaused: false });
    expect(res.body.intakes[1].buildState).toBe('not_interviewed');
    // Boundary: an intake without a BC list or numbers yet carries nulls, never an empty string or NaN.
    expect(res.body.intakes[1]).toMatchObject({ basecampUrl: null, department: null, peopleCount: null, hoursPerYear: null, updatedAt: null });
    expect(mockFindAll).toHaveBeenCalledWith({ order: [['created_at', 'DESC']], limit: 500 });
    // The only link in the list is the Basecamp list; nothing signed.
    expect(JSON.stringify(res.body)).not.toMatch(/token=/);
    expect((JSON.stringify(res.body).match(/https?:[^"]+/g) || []).every((u) => u.startsWith('https://3.basecamp.com/3945211/buckets/49670056/todolists/'))).toBe(true);
    expect(mockDemo).not.toHaveBeenCalled();
  });

  it('empty: no intakes is an empty list', async () => {
    mockFindAll.mockResolvedValue([]);
    expect((await get('/api/board/e-intake', 'ali@colaberry.com')).body).toEqual({ intakes: [] });
  });

  it('failure: a database error is a logged 500 with one safe sentence', async () => {
    mockFindAll.mockRejectedValue(Object.assign(new Error('pg down: password=xyz'), { name: 'ConnectionError' }));
    const res = await get('/api/board/e-intake', 'ali@colaberry.com');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(String(errSpy.mock.calls[0][0])).toContain('board_e_intake_list_failed');
  });

  it('idempotent: two reads give the same list', async () => {
    const a = await get('/api/board/e-intake', 'ali@colaberry.com');
    const b = await get('/api/board/e-intake', 'ali@colaberry.com');
    expect(b.body).toEqual(a.body);
  });
});

describe('one customer', () => {
  it('the file and its text, uncached, with no signed link and no build-service call', async () => {
    const res = await get(`/api/board/e-intake/${ID}`, 'ali@colaberry.com');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.text).toBe('# Middlesex Glass: Enterprise customer file');
    expect(mockFile).toHaveBeenCalledWith(ROW, 'https://enterprise.colaberry.ai');
    expect(JSON.stringify(res.body)).not.toContain('token=');
    expect(mockDemo).not.toHaveBeenCalled();
    // EI4a: Latest from Basecamp, read for the intake's own list in the Enterprise Intake project.
    expect(res.body.basecamp).toEqual({ items: [{ kind: 'comment', id: '1', at: '2026-12-08T15:00:00.000Z', who: 'Ali', text: 'Call booked' }] });
    expect(mockFeed).toHaveBeenCalledWith(ID, { bucket: '49670056', listId: '9001' });
    expect(res.body.progress).toEqual({ noUpdateSince: null, updatesPaused: false }); // no flags read: none shown
  });

  it('EI4b: the list and the file carry each intake\'s progress flags, read ONCE for the whole list', async () => {
    mockFlags.mockImplementation(async (rows: any[]) => new Map([[ID, { noUpdateSince: '2026-12-04T15:26:00.000Z', updatesPaused: true }]]));
    let res = await get('/api/board/e-intake', 'ali@colaberry.com');
    expect(mockFlags).toHaveBeenCalledTimes(1);
    expect(mockFlags.mock.calls[0][0]).toEqual([ROW, OLDER]);
    expect(res.body.intakes[0]).toMatchObject({ noUpdateSince: '2026-12-04T15:26:00.000Z', updatesPaused: true });
    expect(res.body.intakes[1]).toMatchObject({ noUpdateSince: null, updatesPaused: false }); // absent from the map: no flags
    res = await get(`/api/board/e-intake/${ID}`, 'ali@colaberry.com');
    expect(mockFlags.mock.calls[1][0]).toEqual([ROW]);
    expect(res.body.progress).toEqual({ noUpdateSince: '2026-12-04T15:26:00.000Z', updatesPaused: true });
  });

  it('EI4a: no Basecamp list → the feed is asked with no list (noTicket); a stale or unavailable feed passes through', async () => {
    mockFindByPk.mockResolvedValue({ ...ROW, bc_todolist_id: null });
    mockFeed.mockResolvedValue({ items: [], noTicket: true });
    let res = await get(`/api/board/e-intake/${ID}`, 'ali@colaberry.com');
    expect(mockFeed).toHaveBeenLastCalledWith(ID, null);
    expect(res.body.basecamp).toEqual({ items: [], noTicket: true });
    mockFeed.mockResolvedValue({ items: [], stale: true, staleSince: '2026-12-08T15:00:00.000Z' });
    res = await get(`/api/board/e-intake/${ID}`, 'ali@colaberry.com');
    expect(res.body.basecamp).toEqual({ items: [], stale: true, staleSince: '2026-12-08T15:00:00.000Z' });
  });

  it('EI4a: the feed contract is strict: an extra key (say raw HTML) is a contract violation, never passed on', async () => {
    mockFeed.mockResolvedValue({ items: [], html: '<b>x</b>' });
    const res = await get(`/api/board/e-intake/${ID}`, 'ali@colaberry.com');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('<b>x</b>');
  });

  it('a signed link stored anywhere in the file is cut from the JSON too, the rest kept', async () => {
    mockFile.mockResolvedValue({ base: { company: 'Middlesex Glass', research: { summary: 'Demo at https://enterprise.colaberry.ai/cc/x?token=SECRET9 today', news: ['ok https://middlesexglass.com/news'] } }, build: { attempts: 1 } });
    const res = await get(`/api/board/e-intake/${ID}`, 'ali@colaberry.com');
    expect(JSON.stringify(res.body)).not.toContain('SECRET9');
    expect(res.body.file.base.research.summary).toBe('Demo at [link removed] today');
    expect(res.body.file.base.research.news).toEqual(['ok https://middlesexglass.com/news']);
    expect(res.body.file.build.attempts).toBe(1);
  });

  it.each([['not-a-uuid'], ['11111111-2222-4333-8444-55555555555Z']])('a malformed id (%s) is a 404 and reads nothing', async (bad) => {
    expect((await get(`/api/board/e-intake/${bad}`, 'ali@colaberry.com')).status).toBe(404);
    expect(mockFindByPk).not.toHaveBeenCalled();
  });

  it('an unknown id is a 404', async () => {
    mockFindByPk.mockResolvedValue(null);
    expect((await get(`/api/board/e-intake/${ID}`, 'ali@colaberry.com')).status).toBe(404);
    expect(mockFile).not.toHaveBeenCalled();
  });
});

describe('fresh Command Center and demo links', () => {
  it('made on the click, returned once, uncached, and never written to a log', async () => {
    const res = await post(`/api/board/e-intake/${ID}/links`, 'ali@colaberry.com');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(READY);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(mockDemo).toHaveBeenCalledWith(ROW);
    const logged = [...logSpy.mock.calls, ...errSpy.mock.calls].map((c) => c.join(' ')).join('\n');
    expect(logged).not.toContain('SIGNED');
  });

  it('not built yet: the state and message, no links', async () => {
    mockDemo.mockResolvedValue({ state: 'building', message: 'The Command Center and demo are being built.', commandCenterUrl: null, demoUrl: null, linkExpiresAt: null });
    const res = await post(`/api/board/e-intake/${ID}/links`, 'ali@colaberry.com');
    expect(res.body.state).toBe('building');
    expect(res.body.commandCenterUrl).toBeNull();
  });

  it('a build-service error is a logged 500 that leaks no link', async () => {
    mockDemo.mockRejectedValue(new Error('upstream'));
    const res = await post(`/api/board/e-intake/${ID}/links`, 'ali@colaberry.com');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('token=');
  });
});
