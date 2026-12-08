/**
 * POST /api/admin/system/kill-switch at the request level (release 0).
 *
 * ## What this stack is, and what it does not prove
 *
 * The REAL router and auth guards, behind the app's real `traceMiddleware`, its JSON parser setting
 * and its real error handler, in `server.ts`'s order (a structural test below keeps that order
 * honest). It is a partial copy of the app: nginx, the proxy, `auditMiddleware`, `mgmtSectionGate`
 * and the rest of the app are not here, so nothing below is evidence about them.
 *
 * ## Isolation
 *
 * The services and controllers the router imports are mocked; `killSwitchResponse` and the new
 * request check are the real ones. `activateKillSwitch` and `deactivateKillSwitch` throw
 * `unexpected call` unless a test sets a result. Database access and any network connection
 * except to this test's own server are recorded and fail the test.
 */
import express, { type Express } from 'express';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import jwt from 'jsonwebtoken';
import request from 'supertest';

const mockDbCalls: string[] = [];
jest.mock('../../../config/database', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  const { unconnectedSequelize } = require('../../../__tests__/testSupport/configMocks');
  const sequelize = unconnectedSequelize();
  for (const method of ['query', 'transaction', 'authenticate']) {
    sequelize[method] = () => {
      mockDbCalls.push(method);
      throw new Error(`database access in a request test: ${method}`);
    };
  }
  return {
    sequelize,
    connectDatabase: () => {
      mockDbCalls.push('connectDatabase');
      throw new Error('database access in a request test: connectDatabase');
    },
  };
});

const mockActivate = jest.fn();
const mockDeactivate = jest.fn();
const mockParse = jest.fn();
const mockEmitAiEvent = jest.fn();

jest.mock('../../../services/killSwitchActivation', () => ({
  activateKillSwitch: (...a: unknown[]) => mockActivate(...a),
  killSwitchResponse: jest.requireActual('../../../services/killSwitchActivation').killSwitchResponse,
}));
jest.mock('../../../services/killSwitchRequest', () => ({
  ...jest.requireActual('../../../services/killSwitchRequest'),
  parseKillSwitchRequest: (...a: unknown[]) => mockParse(...a),
}));
jest.mock('../../../services/launchSafety', () => ({
  deactivateKillSwitch: (...a: unknown[]) => mockDeactivate(...a),
  isKillSwitchActive: jest.fn(),
  activateWarRoom: jest.fn(),
  deactivateWarRoom: jest.fn(),
  getWarRoomStatus: jest.fn(),
  getThrottleMetrics: jest.fn(),
}));
jest.mock('../../../services/aiEventService', () => ({
  emitAiEvent: (...a: unknown[]) => mockEmitAiEvent(...a),
}));
jest.mock('../../../controllers/aiOpsController', () => ({
  handleGetOverview: jest.fn(),
  handleGetAgents: jest.fn(),
  handleUpdateAgent: jest.fn(),
  handleRunAgent: jest.fn(),
  handleGetActivity: jest.fn(),
  handleGetHealth: jest.fn(),
  handleTriggerScan: jest.fn(),
  handleTriggerCampaignScan: jest.fn(),
  handleGetErrors: jest.fn(),
  handleResolveError: jest.fn(),
  handleGetEvents: jest.fn(),
  handleRestartCampaign: jest.fn(),
  handleGetAgentRegistry: jest.fn(),
  handleGetAgentDetail: jest.fn(),
  handleControlAgent: jest.fn(),
  handleGetExecutionTrace: jest.fn(),
  handleGetActivityDetail: jest.fn(),
  handleGetErrorDetail: jest.fn(),
  handleGetCampaignTimeline: jest.fn(),
  handleDiscoverAgents: jest.fn(),
  handleGetAgentHealthScores: jest.fn(),
}));
jest.mock('../../../services/agentPermissionService', () => ({
  emergencyStopAllAgents: jest.fn(),
  resumeAgentsAfterStop: jest.fn(),
}));
jest.mock('../../../services/launchTelemetry', () => ({ collectTelemetry: jest.fn(), markLaunchTime: jest.fn() }));
jest.mock('../../../services/systemHealthService', () => ({ getSystemHealthMetrics: jest.fn() }));
jest.mock('../../../services/systemControlService', () => ({
  enableSafeMode: jest.fn(),
  disableSafeMode: jest.fn(),
  isSafeModeActive: jest.fn(),
}));
jest.mock('../../../services/systemAutoResponseService', () => ({ getAutoResponseStatus: jest.fn() }));

import aiOpsRoutes from '../aiOpsRoutes';
import { traceMiddleware } from '../../../middlewares/traceMiddleware';
import { errorHandler } from '../../../middlewares/errorHandler';
import { env } from '../../../config/env';
import { sequelize } from '../../../config/database';

const actualRequestCheck = jest.requireActual('../../../services/killSwitchRequest') as typeof import('../../../services/killSwitchRequest');

const ROUTE = '/api/admin/system/kill-switch';
const SRC = path.join(__dirname, '..', '..', '..');
const ROUTER_FILE = path.join(SRC, 'routes', 'admin', 'aiOpsRoutes.ts');
const CONTROLLER_FILE = path.join(SRC, 'controllers', 'killSwitchController.ts');
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const ACTIVATE_JSON = '{"activate":true,"reason":"calls looping"}';
const DEACTIVATE_JSON = '{"activate":false}';
const INVALID_JSON = '{"activate":"true","reason":"calls looping"}';

/** The 400 body, written out rather than imported, so a change to the module cannot pass here silently. */
function rejectionBody(correlationId: unknown): Record<string, unknown> {
  return {
    error: 'ValidationError',
    message: 'Nothing was changed. The request was unclear or was not sent as JSON. This does not show whether the switch is on. '
      + "Send the header 'Content-Type: application/json' and exactly one of the bodies below, with each field only once. "
      + "Check the header before retrying. To stop calls, do not wait for this request: use the runbook's emergency stop.",
    to_turn_on: { activate: true, reason: '<why>' },
    to_turn_off: { activate: false },
    correlation_id: correlationId,
  };
}

// ── Network guard: only this test's own server may be reached ─────────────────────────────────
const networkViolations: string[] = [];
let serverPort = -1;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);
const realConnect = net.Socket.prototype.connect;

function connectTarget(args: unknown[]): { host: string; port: number; path?: string } {
  const first = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
  if (first && typeof first === 'object') {
    const o = first as { host?: string; port?: number | string; path?: string };
    return { host: o.host ?? 'localhost', port: Number(o.port), path: o.path };
  }
  if (typeof first === 'string' && Number.isNaN(Number(first))) return { host: '', port: NaN, path: first };
  return { host: typeof args[1] === 'string' ? args[1] : 'localhost', port: Number(first) };
}

// ── What the server saw, recorded by a test-only first middleware that changes nothing ─────────
interface Seen { contentType: string | undefined; traceId: string | undefined }
const seen: Seen[] = [];

function buildApp(): Express {
  const app = express();
  app.use((req, res, next) => {
    const entry: Seen = { contentType: req.headers['content-type'], traceId: undefined };
    seen.push(entry);
    res.on('finish', () => { entry.traceId = req.traceId; });
    next();
  });
  // server.ts order: traceMiddleware, (webhooks...), express.json({ limit: '5mb' }), (...routers), errorHandler.
  app.use(traceMiddleware);
  app.use(express.json({ limit: '5mb' }));
  app.use(aiOpsRoutes);
  app.use(errorHandler);
  return app;
}

let server: http.Server;
let base = '';
let logs: string[] = [];

beforeAll(async () => {
  net.Socket.prototype.connect = function guardedConnect(this: net.Socket, ...args: unknown[]) {
    const target = connectTarget(args);
    if (target.path || !LOOPBACK.has(target.host) || target.port !== serverPort) {
      const where = target.path ? `socket ${target.path}` : `${target.host}:${target.port}`;
      networkViolations.push(where);
      throw new Error(`network connection outside this test's server: ${where}`);
    }
    return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;
  server = http.createServer(buildApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  serverPort = (server.address() as net.AddressInfo).port;
  base = `http://127.0.0.1:${serverPort}`;
});

afterAll(async () => {
  net.Socket.prototype.connect = realConnect;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  jest.clearAllMocks();
  mockActivate.mockReset().mockImplementation(() => { throw new Error('unexpected call'); });
  mockDeactivate.mockReset().mockImplementation(() => { throw new Error('unexpected call'); });
  mockParse.mockReset().mockImplementation(actualRequestCheck.parseKillSwitchRequest);
  mockEmitAiEvent.mockReset().mockResolvedValue(undefined);
  seen.length = 0;
  logs = [];
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    jest.spyOn(console, level).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')); });
  }
});

afterEach(() => {
  jest.restoreAllMocks();
  expect(mockDbCalls).toEqual([]);
  expect(networkViolations).toEqual([]);
});

// ── Tokens: real signatures, real secret ─────────────────────────────────────────────────────────
function tokenFor(claims: Record<string, unknown>, secret = env.jwtSecret): string {
  return jwt.sign({ sub: 'test-admin', email: 'admin@example.test', ...claims }, secret, { expiresIn: '5m' });
}
function expiredToken(): string {
  return jwt.sign({ sub: 'test-admin', email: 'admin@example.test', role: 'admin', exp: Math.floor(Date.now() / 1000) - 60 }, env.jwtSecret);
}

interface Sent { status: number; body: Record<string, unknown>; text: string }

/** A POST through supertest. `contentType: null` lets superagent pick its own default; use rawPost for none. */
async function post(body: string, opts: { token?: string; contentType?: string; query?: string; headers?: Record<string, string> } = {}): Promise<Sent> {
  let r = request(base).post(`${ROUTE}${opts.query ?? ''}`);
  if (opts.token) r = r.set('Authorization', `Bearer ${opts.token}`);
  for (const [k, v] of Object.entries(opts.headers ?? {})) r = r.set(k, v);
  r = r.set('Content-Type', opts.contentType ?? 'application/json');
  const res = await r.send(body);
  return { status: res.status, body: res.body as Record<string, unknown>, text: res.text };
}

/** A POST with NO Content-Type header at all; superagent would add one, so this uses Node's http directly. */
function rawPost(body: string, token: string): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: serverPort, method: 'POST', path: ROUTE, agent: false,
      headers: { Authorization: `Bearer ${token}`, 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) as Record<string, unknown>, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

function expectNeitherCalled(): void {
  expect(mockActivate).not.toHaveBeenCalled();
  expect(mockDeactivate).not.toHaveBeenCalled();
}

function expectRejection(res: Sent): void {
  expect(res.status).toBe(400);
  expect(res.body).toEqual(rejectionBody(res.body.correlation_id));
  expect(res.body.correlation_id).toMatch(UUID_V4);
  expectNeitherCalled();
}

const FULL_ADMIN = tokenFor({ role: 'admin' });

// ─────────────────────────────────────────────────────────────────────────────────────────────────

describe('isolation and the copy of the app are honest', () => {
  it('every name the router and controller import exists on the module they get (mocked or real)', () => {
    const importLine = /import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g;
    const missing: string[] = [];
    let checked = 0;
    for (const file of [ROUTER_FILE, CONTROLLER_FILE]) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(importLine)) {
        const spec = m[2];
        if (!spec.startsWith('.')) continue;
        // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
        const mod = require(path.resolve(path.dirname(file), spec)) as Record<string, unknown>;
        for (const raw of m[1].split(',')) {
          const name = raw.trim();
          if (!name || name.startsWith('type ')) continue;
          checked += 1;
          if (typeof mod[name] === 'undefined') missing.push(`${spec}: ${name}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(30); // a parser that matched nothing would pass vacuously
    expect(missing).toEqual([]);
  });

  it("server.ts still runs trace, then the 5 MB JSON parser, then the admin routes, then the error handler", () => {
    const server = fs.readFileSync(path.join(SRC, 'server.ts'), 'utf8');
    const at = (s: string): number => server.indexOf(s);
    const order = [
      at('app.use(traceMiddleware);'),
      at("app.use(express.json({ limit: '5mb' }));"),
      at('app.use(adminRoutes);'),
      at('app.use(errorHandler);'),
    ];
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('the kill-switch POST runs requireAdmin, then requireFullAdmin, then the handler', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Express does not type its stack
    const layer = (aiOpsRoutes as any).stack.find((l: any) => l.route?.path === ROUTE && l.route.methods.post);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(layer.route.stack.map((s: any) => s.handle.name)).toEqual(['requireAdmin', 'requireFullAdmin', 'handleKillSwitchRequest']);
  });

  it('POSITIVE CONTROL: the network guard refuses a connection anywhere but this server', () => {
    expect(() => net.connect({ host: '192.0.2.1', port: 80 })).toThrow(/outside this test's server/);
    expect(() => net.connect({ host: '127.0.0.1', port: 5432 })).toThrow(/outside this test's server/);
    expect(networkViolations).toEqual(['192.0.2.1:80', '127.0.0.1:5432']);
    networkViolations.length = 0;
  });

  it('POSITIVE CONTROL: the database guard refuses a query', () => {
    expect(() => sequelize.query('SELECT 1')).toThrow(/database access in a request test/);
    expect(mockDbCalls).toEqual(['query']);
    mockDbCalls.length = 0;
  });

  it('the old route marker text is gone from the router and controller', () => {
    for (const file of [ROUTER_FILE, CONTROLLER_FILE]) {
      expect(fs.readFileSync(file, 'utf8')).not.toContain('reason is required to activate kill switch');
    }
  });
});

describe('denied access: nothing is called, with a valid or an invalid body', () => {
  const cases: Array<[string, string | undefined, number, Record<string, unknown>]> = [
    ['no token', undefined, 401, { error: 'Authentication required' }],
    ['an invalid token', 'not.a.jwt', 401, { error: 'Invalid or expired token' }],
    ['an expired token', expiredToken(), 401, { error: 'Invalid or expired token' }],
    ['a token signed with the wrong secret', tokenFor({ role: 'admin' }, 'not-the-real-secret-0000000000'), 401, { error: 'Invalid or expired token' }],
    ['a role that is not an admin role (sales)', tokenFor({ role: 'sales' }), 403, { error: 'Admin access required' }],
    ['a scoped mgmt_role on an admin token (mentor)', tokenFor({ role: 'admin', mgmt_role: 'mentor' }), 403, {
      error: 'This action is limited to a full administrator. Your role can view this surface but not change it.',
      code: 'full_admin_required',
    }],
  ];

  for (const [label, token, status, body] of cases) {
    for (const [bodyLabel, json] of [['valid activation', ACTIVATE_JSON], ['valid deactivation', DEACTIVATE_JSON], ['invalid', INVALID_JSON]]) {
      it(`${label}, ${bodyLabel} body: ${status}`, async () => {
        mockActivate.mockResolvedValue({ active: true, campaigns_paused: 0, agents_disabled: 0, failed_steps: [] });
        mockDeactivate.mockResolvedValue(undefined);
        const res = await post(json, { token });
        expect(res.status).toBe(status);
        expect(res.body).toEqual(body);
        expectNeitherCalled();
      });
    }
  }
});

describe('allowed access: real signed tokens for every full-admin identity', () => {
  const identities: Array<[string, Record<string, unknown>]> = [
    ['legacy admin (no mgmt_role)', { role: 'admin', email: 'legacy@example.test' }],
    ['super_admin', { role: 'super_admin', email: 'super@example.test' }],
    ['owner', { role: 'super_admin', mgmt_role: 'owner', email: 'owner@example.test' }],
    ['the broad admin role', { role: 'admin', mgmt_role: 'admin', email: 'broad@example.test' }],
  ];

  for (const [label, claims] of identities) {
    const token = tokenFor(claims);
    it(`${label}: a valid activation calls only activateKillSwitch, once, with the reason and email`, async () => {
      mockActivate.mockResolvedValue({ active: true, campaigns_paused: 2, agents_disabled: 3, failed_steps: [] });
      const res = await post(ACTIVATE_JSON, { token });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, active: true, campaigns_paused: 2, agents_disabled: 3, failed_steps: [] });
      expect(mockActivate.mock.calls).toEqual([['calls looping', claims.email]]);
      expect(mockDeactivate).not.toHaveBeenCalled();
    });

    it(`${label}: a valid deactivation calls only deactivateKillSwitch, once, with the email`, async () => {
      mockDeactivate.mockResolvedValue(undefined);
      const res = await post(DEACTIVATE_JSON, { token });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, active: false });
      expect(mockDeactivate.mock.calls).toEqual([[claims.email]]);
      expect(mockActivate).not.toHaveBeenCalled();
    });

    it(`${label}: an invalid request gets the 400 and calls neither`, async () => {
      expectRejection(await post(INVALID_JSON, { token }));
    });
  }
});

describe('the JSON header: a correct body without it changes nothing', () => {
  const wrongTypes = [
    'application/x-www-form-urlencoded',
    'text/plain',
    'application/octet-stream',
    'multipart/form-data; boundary=xyz',
    'application/vnd.api+json',
  ];

  for (const contentType of wrongTypes) {
    for (const [label, json] of [['activation', ACTIVATE_JSON], ['deactivation', DEACTIVATE_JSON]]) {
      it(`${contentType}: the correct ${label} body gets the 400`, async () => {
        const res = await post(json, { token: FULL_ADMIN, contentType });
        expectRejection(res);
        expect(seen[0].contentType).toBe(contentType);
      });
    }
  }

  for (const [label, json] of [['activation', ACTIVATE_JSON], ['deactivation', DEACTIVATE_JSON]]) {
    it(`no Content-Type at all: the correct ${label} body gets the 400`, async () => {
      const res = await rawPost(json, FULL_ADMIN);
      expect(seen).toHaveLength(1);
      expect(seen[0].contentType).toBeUndefined(); // the header really was missing on the server
      expectRejection(res);
    });
  }

  it('a real form body (activate=true&reason=x) gets the 400', async () => {
    expectRejection(await post('activate=true&reason=x', { token: FULL_ADMIN, contentType: 'application/x-www-form-urlencoded' }));
  });

  it('application/json; charset=utf-8 works normally', async () => {
    mockActivate.mockResolvedValue({ active: true, campaigns_paused: 1, agents_disabled: 1, failed_steps: [] });
    const res = await post(ACTIVATE_JSON, { token: FULL_ADMIN, contentType: 'application/json; charset=utf-8' });
    expect(res.status).toBe(200);
    expect(mockActivate.mock.calls).toEqual([['calls looping', 'admin@example.test']]);
    expect(mockDeactivate).not.toHaveBeenCalled();
  });
});

describe('every row of the handler table, as a real JSON request', () => {
  const rows: Array<[string, string, 'activate' | 'deactivate' | 'reject']> = [
    ['activate true + reason', '{"activate":true,"reason":"why"}', 'activate'],
    ['activate true + reason + extra fields', '{"activate":true,"reason":"why","extra":1,"note":"n"}', 'activate'],
    ['activate true + reason + own __proto__', '{"activate":true,"reason":"why","__proto__":{"x":1}}', 'activate'],
    ['activate true, reason missing', '{"activate":true}', 'reject'],
    ['activate true, reason blank', '{"activate":true,"reason":""}', 'reject'],
    ['activate true, reason whitespace', '{"activate":true,"reason":" \\t\\n "}', 'reject'],
    ['activate true, reason non-breaking spaces', '{"activate":true,"reason":"\\u00a0\\u00a0"}', 'reject'],
    ['activate true, reason null', '{"activate":true,"reason":null}', 'reject'],
    ['activate true, reason a number', '{"activate":true,"reason":5}', 'reject'],
    ['activate true, reason a list', '{"activate":true,"reason":["why"]}', 'reject'],
    ['activate true, reason inside own __proto__', '{"activate":true,"__proto__":{"reason":"why"}}', 'reject'],
    ['activate false', '{"activate":false}', 'deactivate'],
    ['activate false + text reason', '{"activate":false,"reason":"clear"}', 'deactivate'],
    ['activate false + blank reason', '{"activate":false,"reason":""}', 'deactivate'],
    ['activate false + extra field', '{"activate":false,"extra":1}', 'reject'],
    ['activate false + reason + extra field', '{"activate":false,"reason":"r","extra":1}', 'reject'],
    ['activate false + own __proto__', '{"activate":false,"__proto__":{"x":1}}', 'reject'],
    ['activate false + reason inside own __proto__', '{"activate":false,"__proto__":{"reason":"r"}}', 'reject'],
    ['activate false + null reason', '{"activate":false,"reason":null}', 'reject'],
    ['activate false + number reason', '{"activate":false,"reason":0}', 'reject'],
    ['activate missing', '{"reason":"why"}', 'reject'],
    ['activate inside own __proto__', '{"__proto__":{"activate":true},"reason":"why"}', 'reject'],
    ['activate null', '{"activate":null,"reason":"why"}', 'reject'],
    ['activate 1', '{"activate":1,"reason":"why"}', 'reject'],
    ['activate 0', '{"activate":0}', 'reject'],
    ['activate "true"', '{"activate":"true","reason":"why"}', 'reject'],
    ['activate "false"', '{"activate":"false"}', 'reject'],
    ['activate a list', '{"activate":[true],"reason":"why"}', 'reject'],
    ['activate an object', '{"activate":{"v":true},"reason":"why"}', 'reject'],
    ['{}', '{}', 'reject'],
    ['an empty body with the JSON header', '', 'reject'],
    ['a list', '[]', 'reject'],
    ['a list holding a request', '[{"activate":true,"reason":"why"}]', 'reject'],
    ['duplicate keys, true then false (known limit: read as a deactivation)', '{"activate":true,"reason":"x","activate":false}', 'deactivate'],
    ['duplicate keys, false then true (known limit: read as an activation)', '{"activate":false,"reason":"x","activate":true}', 'activate'],
  ];

  for (const [label, json, expected] of rows) {
    it(`${label}: ${expected}`, async () => {
      mockActivate.mockResolvedValue({ active: true, campaigns_paused: 0, agents_disabled: 0, failed_steps: [] });
      mockDeactivate.mockResolvedValue(undefined);
      const res = await post(json, { token: FULL_ADMIN });
      if (expected === 'reject') {
        expectRejection(res);
      } else if (expected === 'activate') {
        expect(res.status).toBe(200);
        expect(mockActivate).toHaveBeenCalledTimes(1);
        expect(mockDeactivate).not.toHaveBeenCalled();
      } else {
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, active: false });
        expect(mockDeactivate).toHaveBeenCalledTimes(1);
        expect(mockActivate).not.toHaveBeenCalled();
      }
    });
  }
});

describe('bodies that never reach the handler (existing behaviour, recorded): 500, nothing called', () => {
  const big = `{"activate":true,"reason":"${'x'.repeat(5 * 1024 * 1024)}"}`;
  const cases: Array<[string, string, string]> = [
    ['invalid JSON', '{"activate": true,', 'application/json'],
    ['JSON null', 'null', 'application/json'],
    ['JSON true', 'true', 'application/json'],
    ['JSON number', '5', 'application/json'],
    ['JSON text', '"text"', 'application/json'],
    ['only spaces', '   ', 'application/json'],
    ['an unsupported character set', ACTIVATE_JSON, 'application/json; charset=latin1'],
    ['a body over 5 MB', big, 'application/json'],
  ];
  for (const [label, body, contentType] of cases) {
    it(label, async () => {
      mockActivate.mockResolvedValue({ active: true, campaigns_paused: 0, agents_disabled: 0, failed_steps: [] });
      mockDeactivate.mockResolvedValue(undefined);
      const res = await post(body, { token: FULL_ADMIN, contentType });
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Internal server error' });
      expect(mockParse).not.toHaveBeenCalled();
      expectNeitherCalled();
    });
  }

  it('the parser rejects even without a token (it runs before authentication)', async () => {
    const res = await post('{"activate": true,', {});
    expect(res.status).toBe(500);
    expectNeitherCalled();
  });
});

describe('accepted requests: exact responses through the real killSwitchResponse', () => {
  it('complete activation: 200 with the whole result', async () => {
    mockActivate.mockResolvedValue({ active: true, campaigns_paused: 4, agents_disabled: 8, failed_steps: ['record_event'] });
    const res = await post(ACTIVATE_JSON, { token: FULL_ADMIN });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, active: true, campaigns_paused: 4, agents_disabled: 8, failed_steps: ['record_event'] });
  });

  it('incomplete activation: 500 with the whole result', async () => {
    mockActivate.mockResolvedValue({ active: true, campaigns_paused: 0, agents_disabled: 8, failed_steps: ['pause_campaigns'] });
    const res = await post(ACTIVATE_JSON, { token: FULL_ADMIN });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      error: 'Kill switch activation is incomplete. The flag is ON. Not confirmed: pause_campaigns. Activating again is safe.',
      active: true, campaigns_paused: 0, agents_disabled: 8, failed_steps: ['pause_campaigns'],
    });
  });

  it('activation whose flag could not be read (active: null): 500 with the whole result', async () => {
    mockActivate.mockResolvedValue({ active: null, campaigns_paused: 1, agents_disabled: 1, failed_steps: [] });
    const res = await post(ACTIVATE_JSON, { token: FULL_ADMIN });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      error: 'Kill switch activation is incomplete. The flag could not be read. Activating again is safe.',
      active: null, campaigns_paused: 1, agents_disabled: 1, failed_steps: [],
    });
  });

  it('a reason is passed through unchanged, spaces and all', async () => {
    mockActivate.mockResolvedValue({ active: true, campaigns_paused: 0, agents_disabled: 0, failed_steps: [] });
    await post('{"activate":true,"reason":"  why  "}', { token: FULL_ADMIN });
    expect(mockActivate.mock.calls).toEqual([['  why  ', 'admin@example.test']]);
  });

  it('activation throws: the existing 500 with its message', async () => {
    mockActivate.mockRejectedValue(new Error('activation exploded'));
    const res = await post(ACTIVATE_JSON, { token: FULL_ADMIN });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'activation exploded' });
    expect(mockDeactivate).not.toHaveBeenCalled();
  });

  it('deactivation throws: the existing 500 with its message', async () => {
    mockDeactivate.mockRejectedValue(new Error('deactivation exploded'));
    const res = await post(DEACTIVATE_JSON, { token: FULL_ADMIN });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'deactivation exploded' });
    expect(mockActivate).not.toHaveBeenCalled();
  });
});

describe('failures inside the check', () => {
  it('a rejected request sent twice changes nothing either time, with a new ID each time', async () => {
    const first = await post(INVALID_JSON, { token: FULL_ADMIN });
    const second = await post(INVALID_JSON, { token: FULL_ADMIN });
    expectRejection(first);
    expectRejection(second);
    expect(first.body.correlation_id).not.toBe(second.body.correlation_id);
  });

  it('an unexpected validation error: fixed 500, nothing called, no marker in the response or log', async () => {
    mockParse.mockImplementation(() => { throw new Error('MARKER_parse_explosion_7c1e'); });
    const res = await post(ACTIVATE_JSON, { token: FULL_ADMIN });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'InternalError', message: 'Nothing was changed. The request could not be checked.', correlation_id: res.body.correlation_id });
    expect(res.body.correlation_id).toMatch(UUID_V4);
    expectNeitherCalled();
    expect(res.text).not.toContain('MARKER');
    expect(logs.join('\n')).not.toContain('MARKER');
    const line = logs.map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .find((l) => l?.event === 'kill_switch.request_check_failed');
    expect(line).toMatchObject({ level: 'error', service: 'launch-safety', outcome: 'failure', correlation_id: res.body.correlation_id });
  });

  it('an unknown action: 500 with the fixed message, and neither function is called (default never deactivates)', async () => {
    mockParse.mockReturnValue({ action: 'MARKER_unknown_action' });
    mockActivate.mockResolvedValue({ active: true, campaigns_paused: 0, agents_disabled: 0, failed_steps: [] });
    mockDeactivate.mockResolvedValue(undefined);
    const res = await post(DEACTIVATE_JSON, { token: FULL_ADMIN });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Nothing was changed. The kill switch request had an action this server does not handle.' });
    expectNeitherCalled();
    expect(res.text).not.toContain('MARKER');
  });
});

describe('nothing from the caller is echoed by the check', () => {
  it('no marker from the body, a field name, the reason, the query, x-trace-id or another header appears', async () => {
    const res = await post(
      '{"activate":"MARKER_BODY_VALUE","MARKER_FIELD_NAME":1,"reason":"MARKER_REASON"}',
      { token: FULL_ADMIN, query: '?q=MARKER_QUERY', headers: { 'x-trace-id': 'MARKER_TRACE_ID', 'x-other': 'MARKER_HEADER' } },
    );
    // traceMiddleware really ran on this request; otherwise the check below could pass untested.
    expect(seen[0].traceId).toBe('MARKER_TRACE_ID');

    expectRejection(res);
    expect(res.text).not.toContain('MARKER');
    const checkLines = logs.filter((l) => l.includes('kill_switch.request_'));
    expect(checkLines).toHaveLength(1);
    expect(logs.join('\n')).not.toContain('MARKER');

    const line = JSON.parse(checkLines[0]) as Record<string, unknown>;
    expect(line).toEqual({
      timestamp: expect.any(String),
      service: 'launch-safety',
      level: 'warn',
      event: 'kill_switch.request_rejected',
      outcome: 'failure',
      error_class: 'ValidationError',
      correlation_id: res.body.correlation_id,
    });
    expect(res.body.correlation_id).toMatch(UUID_V4);
    expect(res.body.correlation_id).not.toBe('MARKER_TRACE_ID');
  });
});
