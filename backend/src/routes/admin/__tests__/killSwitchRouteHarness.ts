/**
 * Shared harness for the kill-switch route's request-level suites (release 0). Not a test file.
 *
 * ## What the stack is, and what it does not prove
 *
 * The REAL router and auth guards, behind the app's real `traceMiddleware`, its JSON parser setting
 * and its real error handler, in `server.ts`'s order (a structural test keeps that order honest).
 * It is a partial copy of the app: nginx, the proxy, `auditMiddleware`, `mgmtSectionGate` and the
 * rest of the app are not here, so nothing run through it is evidence about them.
 *
 * ## Isolation
 *
 * Each suite mocks every module the router and controller import, using the factories in
 * `mockModules` below; `killSwitchResponse` and the request check stay real. `activateKillSwitch`
 * and `deactivateKillSwitch` throw `unexpected call` unless a test sets a result. Database access
 * and any network connection except to the suite's own server are recorded and fail the test.
 */
import express, { type Express, type Router } from 'express';
import http from 'http';
import net from 'net';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { traceMiddleware } from '../../../middlewares/traceMiddleware';
import { errorHandler } from '../../../middlewares/errorHandler';
import { env } from '../../../config/env';

export const ROUTE = '/api/admin/system/kill-switch';
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const ACTIVATE_JSON = '{"activate":true,"reason":"calls looping"}';
export const DEACTIVATE_JSON = '{"activate":false}';
export const INVALID_JSON = '{"activate":"true","reason":"calls looping"}';
/** The old route's 400 text, which marks the old code for a rollback. Built, so this file does not contain it. */
export const OLD_ROUTE_MARKER = ['reason is required', 'to activate kill switch'].join(' ');

export const mocks = {
  activate: jest.fn(),
  deactivate: jest.fn(),
  parse: jest.fn(),
  emitAiEvent: jest.fn(),
  dbCalls: [] as string[],
};

const fn = (): jest.Mock => jest.fn();

/** Factories for `jest.mock`. Each must list every name the router and controller import. */
export const mockModules = {
  database: (): Record<string, unknown> => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const { unconnectedSequelize } = require('../../../__tests__/testSupport/configMocks');
    const sequelize = unconnectedSequelize();
    for (const method of ['query', 'transaction', 'authenticate']) {
      sequelize[method] = () => {
        mocks.dbCalls.push(method);
        throw new Error(`database access in a request test: ${method}`);
      };
    }
    return {
      sequelize,
      connectDatabase: () => {
        mocks.dbCalls.push('connectDatabase');
        throw new Error('database access in a request test: connectDatabase');
      },
    };
  },
  killSwitchActivation: (): Record<string, unknown> => ({
    activateKillSwitch: (...a: unknown[]) => mocks.activate(...a),
    killSwitchResponse: jest.requireActual('../../../services/killSwitchActivation').killSwitchResponse,
  }),
  killSwitchRequest: (): Record<string, unknown> => ({
    ...jest.requireActual('../../../services/killSwitchRequest'),
    parseKillSwitchRequest: (...a: unknown[]) => mocks.parse(...a),
  }),
  /** Provides the strict reader too (launchSafetyMocks.guard); it answers whatever `isKillSwitchActive` answers. */
  launchSafety: (): Record<string, unknown> => {
    const isKillSwitchActive = fn();
    return {
      deactivateKillSwitch: (...a: unknown[]) => mocks.deactivate(...a),
      isKillSwitchActive, isKillSwitchActiveStrict: () => isKillSwitchActive(),
      activateWarRoom: fn(), deactivateWarRoom: fn(), getWarRoomStatus: fn(), getThrottleMetrics: fn(),
    };
  },
  aiEventService: (): Record<string, unknown> => ({ emitAiEvent: (...a: unknown[]) => mocks.emitAiEvent(...a) }),
  aiOpsController: (): Record<string, unknown> => Object.fromEntries([
    'handleGetOverview', 'handleGetAgents', 'handleUpdateAgent', 'handleRunAgent', 'handleGetActivity', 'handleGetHealth',
    'handleTriggerScan', 'handleTriggerCampaignScan', 'handleGetErrors', 'handleResolveError', 'handleGetEvents',
    'handleRestartCampaign', 'handleGetAgentRegistry', 'handleGetAgentDetail', 'handleControlAgent', 'handleGetExecutionTrace',
    'handleGetActivityDetail', 'handleGetErrorDetail', 'handleGetCampaignTimeline', 'handleDiscoverAgents', 'handleGetAgentHealthScores',
  ].map((name) => [name, fn()])),
  agentPermissionService: (): Record<string, unknown> => ({ emergencyStopAllAgents: fn(), resumeAgentsAfterStop: fn() }),
  launchTelemetry: (): Record<string, unknown> => ({ collectTelemetry: fn(), markLaunchTime: fn() }),
  systemHealthService: (): Record<string, unknown> => ({ getSystemHealthMetrics: fn() }),
  systemControlService: (): Record<string, unknown> => ({ enableSafeMode: fn(), disableSafeMode: fn(), isSafeModeActive: fn() }),
  systemAutoResponseService: (): Record<string, unknown> => ({ getAutoResponseStatus: fn() }),
};

/** The 400 body, written out rather than imported, so a change to the module cannot pass silently. */
export function rejectionBody(correlationId: unknown): Record<string, unknown> {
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

export function tokenFor(claims: Record<string, unknown>, secret = env.jwtSecret): string {
  return jwt.sign({ sub: 'test-admin', email: 'admin@example.test', ...claims }, secret, { expiresIn: '5m' });
}
export function expiredToken(): string {
  return jwt.sign({ sub: 'test-admin', email: 'admin@example.test', role: 'admin', exp: Math.floor(Date.now() / 1000) - 60 }, env.jwtSecret);
}
export const FULL_ADMIN = (): string => tokenFor({ role: 'admin' });

export interface Sent { status: number; body: Record<string, unknown>; text: string }
export interface Seen { contentType: string | undefined; traceId: string | undefined }
export interface PostOptions { token?: string; contentType?: string; query?: string; headers?: Record<string, string> }

export interface Harness {
  /** A POST through supertest; the Content-Type defaults to application/json. */
  post(body: string, opts?: PostOptions): Promise<Sent>;
  /** A POST with NO Content-Type header at all (superagent would add one, so this uses Node's http). */
  rawPost(body: string, token: string): Promise<Sent>;
  /** What the server saw, per request, recorded by a test-only first middleware that changes nothing. */
  seen: Seen[];
  /** Every console line written during the current test. */
  logs: string[];
  networkViolations: string[];
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);

function connectTarget(args: unknown[]): { host: string; port: number; path?: string } {
  const first = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
  if (first && typeof first === 'object') {
    const o = first as { host?: string; port?: number | string; path?: string };
    return { host: o.host ?? 'localhost', port: Number(o.port), path: o.path };
  }
  if (typeof first === 'string' && Number.isNaN(Number(first))) return { host: '', port: NaN, path: first };
  return { host: typeof args[1] === 'string' ? args[1] : 'localhost', port: Number(first) };
}

/** Registers the suite's hooks and returns the harness. Call once, at the top level of a suite file. */
export function installHarness(router: Router): Harness {
  const h: Harness = { post: undefined as never, rawPost: undefined as never, seen: [], logs: [], networkViolations: [] };
  const realConnect = net.Socket.prototype.connect;
  const actualParse = (jest.requireActual('../../../services/killSwitchRequest') as typeof import('../../../services/killSwitchRequest')).parseKillSwitchRequest;
  let server: http.Server;
  let port = -1;

  function buildApp(): Express {
    const app = express();
    app.use((req, res, next) => {
      const entry: Seen = { contentType: req.headers['content-type'], traceId: undefined };
      h.seen.push(entry);
      res.on('finish', () => { entry.traceId = req.traceId; });
      next();
    });
    // server.ts order: traceMiddleware, (webhooks...), express.json({ limit: '5mb' }), (...routers), errorHandler.
    app.use(traceMiddleware);
    app.use(express.json({ limit: '5mb' }));
    app.use(router);
    app.use(errorHandler);
    return app;
  }

  h.post = async (body, opts = {}) => {
    let r = request(`http://127.0.0.1:${port}`).post(`${ROUTE}${opts.query ?? ''}`);
    if (opts.token) r = r.set('Authorization', `Bearer ${opts.token}`);
    for (const [k, v] of Object.entries(opts.headers ?? {})) r = r.set(k, v);
    r = r.set('Content-Type', opts.contentType ?? 'application/json');
    const res = await r.send(body);
    return { status: res.status, body: res.body as Record<string, unknown>, text: res.text };
  };

  h.rawPost = (body, token) => new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path: ROUTE, agent: false,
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

  beforeAll(async () => {
    // The guard test only reads the jest.mock text; this proves the mock the suite really got has the strict reader.
    const launchSafety = jest.requireMock('../../../services/launchSafety') as Record<string, unknown>;
    if (typeof launchSafety.isKillSwitchActiveStrict !== 'function') {
      throw new Error('launchSafety mock lacks isKillSwitchActiveStrict: use mockModules.launchSafety()');
    }
    net.Socket.prototype.connect = function guardedConnect(this: net.Socket, ...args: unknown[]) {
      const target = connectTarget(args);
      if (target.path || !LOOPBACK.has(target.host) || target.port !== port) {
        const where = target.path ? `socket ${target.path}` : `${target.host}:${target.port}`;
        h.networkViolations.push(where);
        throw new Error(`network connection outside this test's server: ${where}`);
      }
      return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
    } as typeof net.Socket.prototype.connect;
    server = http.createServer(buildApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as net.AddressInfo).port;
  });

  afterAll(async () => {
    net.Socket.prototype.connect = realConnect;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mocks.activate.mockReset().mockImplementation(() => { throw new Error('unexpected call'); });
    mocks.deactivate.mockReset().mockImplementation(() => { throw new Error('unexpected call'); });
    mocks.parse.mockReset().mockImplementation(actualParse);
    mocks.emitAiEvent.mockReset().mockResolvedValue(undefined);
    h.seen.length = 0;
    h.logs.length = 0;
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      jest.spyOn(console, level).mockImplementation((...a: unknown[]) => { h.logs.push(a.map(String).join(' ')); });
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    expect(mocks.dbCalls).toEqual([]);
    expect(h.networkViolations).toEqual([]);
  });

  return h;
}

/** Resolve both functions, so a test that expects a change can see it as a 200. */
export function allowBoth(): void {
  mocks.activate.mockResolvedValue({ active: true, campaigns_paused: 0, agents_disabled: 0, failed_steps: [] });
  mocks.deactivate.mockResolvedValue(undefined);
}

export function expectNeitherCalled(): void {
  expect(mocks.activate).not.toHaveBeenCalled();
  expect(mocks.deactivate).not.toHaveBeenCalled();
}

/** Neither function called is checked FIRST, so a request that changed the switch fails on exactly that. */
export function expectRejection(res: Sent): void {
  expectNeitherCalled();
  expect(res.status).toBe(400);
  expect(res.body).toEqual(rejectionBody(res.body.correlation_id));
  expect(res.body.correlation_id).toMatch(UUID_V4);
}
