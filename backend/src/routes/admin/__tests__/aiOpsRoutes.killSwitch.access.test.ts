/**
 * POST /api/admin/system/kill-switch at the request level, part 1 of 2 (release 0): who may call
 * it, the JSON header, and that the copy of the app is honest. Part 2 is
 * `aiOpsRoutes.killSwitch.requests.test.ts`. The stack, its limits and its isolation are described
 * in `killSwitchRouteHarness.ts`.
 */
/* eslint-disable @typescript-eslint/no-var-requires, global-require -- jest.mock factories load the shared harness lazily */
jest.mock('../../../config/database', () => require('./killSwitchRouteHarness').mockModules.database());
jest.mock('../../../services/killSwitchActivation', () => require('./killSwitchRouteHarness').mockModules.killSwitchActivation());
jest.mock('../../../services/killSwitchRequest', () => require('./killSwitchRouteHarness').mockModules.killSwitchRequest());
jest.mock('../../../services/launchSafety', () => { const __m = require('./killSwitchRouteHarness').mockModules.launchSafety(); return { ...__m, isKillSwitchActiveStrict: () => (__m.isKillSwitchActive as () => unknown)() }; });
jest.mock('../../../services/aiEventService', () => require('./killSwitchRouteHarness').mockModules.aiEventService());
jest.mock('../../../controllers/aiOpsController', () => require('./killSwitchRouteHarness').mockModules.aiOpsController());
jest.mock('../../../services/agentPermissionService', () => require('./killSwitchRouteHarness').mockModules.agentPermissionService());
jest.mock('../../../services/launchTelemetry', () => require('./killSwitchRouteHarness').mockModules.launchTelemetry());
jest.mock('../../../services/systemHealthService', () => require('./killSwitchRouteHarness').mockModules.systemHealthService());
jest.mock('../../../services/systemControlService', () => require('./killSwitchRouteHarness').mockModules.systemControlService());
jest.mock('../../../services/systemAutoResponseService', () => require('./killSwitchRouteHarness').mockModules.systemAutoResponseService());
/* eslint-enable @typescript-eslint/no-var-requires, global-require */

import fs from 'fs';
import net from 'net';
import path from 'path';
import aiOpsRoutes from '../aiOpsRoutes';
import { sequelize } from '../../../config/database';
import {
  ACTIVATE_JSON, DEACTIVATE_JSON, FULL_ADMIN, INVALID_JSON, OLD_ROUTE_MARKER, ROUTE,
  allowBoth, expectNeitherCalled, expectRejection, expiredToken, installHarness, mocks, tokenFor,
} from './killSwitchRouteHarness';

const h = installHarness(aiOpsRoutes);
const SRC = path.join(__dirname, '..', '..', '..');
const ROUTER_FILE = path.join(SRC, 'routes', 'admin', 'aiOpsRoutes.ts');
const CONTROLLER_FILE = path.join(SRC, 'controllers', 'killSwitchController.ts');

describe('isolation and the copy of the app are honest', () => {
  it('every name the router and controller import exists on the module they get (mocked or real)', () => {
    const importLine = /import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g;
    const missing: string[] = [];
    let checked = 0;
    for (const file of [ROUTER_FILE, CONTROLLER_FILE]) {
      for (const m of fs.readFileSync(file, 'utf8').matchAll(importLine)) {
        if (!m[2].startsWith('.')) continue;
        // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
        const mod = require(path.resolve(path.dirname(file), m[2])) as Record<string, unknown>;
        for (const raw of m[1].split(',')) {
          const name = raw.trim();
          if (!name || name.startsWith('type ')) continue;
          checked += 1;
          if (typeof mod[name] === 'undefined') missing.push(`${m[2]}: ${name}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(30); // a parser that matched nothing would pass vacuously
    expect(missing).toEqual([]);
  });

  it('server.ts still runs trace, then the 5 MB JSON parser, then the admin routes, then the error handler', () => {
    const server = fs.readFileSync(path.join(SRC, 'server.ts'), 'utf8');
    const order = ['app.use(traceMiddleware);', "app.use(express.json({ limit: '5mb' }));", 'app.use(adminRoutes);', 'app.use(errorHandler);']
      .map((s) => server.indexOf(s));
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
    expect(h.networkViolations).toEqual(['192.0.2.1:80', '127.0.0.1:5432']);
    h.networkViolations.length = 0;
  });

  it('POSITIVE CONTROL: the database guard refuses a query', () => {
    expect(() => sequelize.query('SELECT 1')).toThrow(/database access in a request test/);
    expect(mocks.dbCalls).toEqual(['query']);
    mocks.dbCalls.length = 0;
  });

  it('the old route marker text is gone from the router and controller', () => {
    for (const file of [ROUTER_FILE, CONTROLLER_FILE]) expect(fs.readFileSync(file, 'utf8')).not.toContain(OLD_ROUTE_MARKER);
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
        allowBoth();
        const res = await h.post(json, { token });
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
      mocks.activate.mockResolvedValue({ active: true, campaigns_paused: 2, agents_disabled: 3, failed_steps: [] });
      const res = await h.post(ACTIVATE_JSON, { token });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, active: true, campaigns_paused: 2, agents_disabled: 3, failed_steps: [] });
      expect(mocks.activate.mock.calls).toEqual([['calls looping', claims.email]]);
      expect(mocks.deactivate).not.toHaveBeenCalled();
    });

    it(`${label}: a valid deactivation calls only deactivateKillSwitch, once, with the email`, async () => {
      mocks.deactivate.mockResolvedValue(undefined);
      const res = await h.post(DEACTIVATE_JSON, { token });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, active: false });
      expect(mocks.deactivate.mock.calls).toEqual([[claims.email]]);
      expect(mocks.activate).not.toHaveBeenCalled();
    });

    it(`${label}: an invalid request gets the 400 and calls neither`, async () => {
      allowBoth();
      expectRejection(await h.post(INVALID_JSON, { token }));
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
  const bodies = [['activation', ACTIVATE_JSON], ['deactivation', DEACTIVATE_JSON]];

  for (const contentType of wrongTypes) {
    for (const [label, json] of bodies) {
      it(`${contentType}: the correct ${label} body gets the 400`, async () => {
        allowBoth();
        const res = await h.post(json, { token: FULL_ADMIN(), contentType });
        expectRejection(res);
        expect(h.seen[0].contentType).toBe(contentType);
      });
    }
  }

  for (const [label, json] of bodies) {
    it(`no Content-Type at all: the correct ${label} body gets the 400`, async () => {
      allowBoth();
      const res = await h.rawPost(json, FULL_ADMIN());
      expect(h.seen).toHaveLength(1);
      expect(h.seen[0].contentType).toBeUndefined(); // the header really was missing on the server
      expectRejection(res);
    });
  }

  it('a real form body (activate=true&reason=x) gets the 400', async () => {
    allowBoth();
    expectRejection(await h.post('activate=true&reason=x', { token: FULL_ADMIN(), contentType: 'application/x-www-form-urlencoded' }));
  });

  it('application/json; charset=utf-8 works normally', async () => {
    mocks.activate.mockResolvedValue({ active: true, campaigns_paused: 1, agents_disabled: 1, failed_steps: [] });
    const res = await h.post(ACTIVATE_JSON, { token: FULL_ADMIN(), contentType: 'application/json; charset=utf-8' });
    expect(res.status).toBe(200);
    expect(mocks.activate.mock.calls).toEqual([['calls looping', 'admin@example.test']]);
    expect(mocks.deactivate).not.toHaveBeenCalled();
  });
});
