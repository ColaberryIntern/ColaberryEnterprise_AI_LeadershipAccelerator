/**
 * POST /api/admin/system/kill-switch at the request level, part 2 of 2 (release 0): every row of
 * the handler table, bodies that never reach the handler, accepted responses, failures inside the
 * check, and that nothing from the caller is echoed. Part 1 is `aiOpsRoutes.killSwitch.access.test.ts`.
 * The stack, its limits and its isolation are described in `killSwitchRouteHarness.ts`.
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

import aiOpsRoutes from '../aiOpsRoutes';
import {
  ACTIVATE_JSON, DEACTIVATE_JSON, FULL_ADMIN, INVALID_JSON, UUID_V4,
  allowBoth, expectNeitherCalled, expectRejection, installHarness, mocks,
} from './killSwitchRouteHarness';

const h = installHarness(aiOpsRoutes);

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
      allowBoth();
      const res = await h.post(json, { token: FULL_ADMIN() });
      if (expected === 'reject') {
        expectRejection(res);
      } else if (expected === 'activate') {
        expect(mocks.activate).toHaveBeenCalledTimes(1);
        expect(mocks.deactivate).not.toHaveBeenCalled();
        expect(res.status).toBe(200);
      } else {
        expect(mocks.deactivate).toHaveBeenCalledTimes(1);
        expect(mocks.activate).not.toHaveBeenCalled();
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, active: false });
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
      allowBoth();
      const res = await h.post(body, { token: FULL_ADMIN(), contentType });
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Internal server error' });
      expect(mocks.parse).not.toHaveBeenCalled();
      expectNeitherCalled();
    });
  }

  it('the parser rejects even without a token (it runs before authentication)', async () => {
    allowBoth();
    const res = await h.post('{"activate": true,', {});
    expect(res.status).toBe(500);
    expectNeitherCalled();
  });
});

describe('accepted requests: exact responses through the real killSwitchResponse', () => {
  it('complete activation: 200 with the whole result', async () => {
    mocks.activate.mockResolvedValue({ active: true, campaigns_paused: 4, agents_disabled: 8, failed_steps: ['record_event'] });
    const res = await h.post(ACTIVATE_JSON, { token: FULL_ADMIN() });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, active: true, campaigns_paused: 4, agents_disabled: 8, failed_steps: ['record_event'] });
    expect(mocks.activate).toHaveBeenCalledTimes(1);
  });

  it('incomplete activation: 500 with the whole result', async () => {
    mocks.activate.mockResolvedValue({ active: true, campaigns_paused: 0, agents_disabled: 8, failed_steps: ['pause_campaigns'] });
    const res = await h.post(ACTIVATE_JSON, { token: FULL_ADMIN() });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      error: 'Kill switch activation is incomplete. The flag is ON. Not confirmed: pause_campaigns. Activating again is safe.',
      active: true, campaigns_paused: 0, agents_disabled: 8, failed_steps: ['pause_campaigns'],
    });
  });

  it('activation whose flag could not be read (active: null): 500 with the whole result', async () => {
    mocks.activate.mockResolvedValue({ active: null, campaigns_paused: 1, agents_disabled: 1, failed_steps: [] });
    const res = await h.post(ACTIVATE_JSON, { token: FULL_ADMIN() });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      error: 'Kill switch activation is incomplete. The flag could not be read. Activating again is safe.',
      active: null, campaigns_paused: 1, agents_disabled: 1, failed_steps: [],
    });
  });

  it('a reason is passed through unchanged, spaces and all', async () => {
    allowBoth();
    await h.post('{"activate":true,"reason":"  why  "}', { token: FULL_ADMIN() });
    expect(mocks.activate.mock.calls).toEqual([['  why  ', 'admin@example.test']]);
  });

  it('activation throws: the existing 500 with its message', async () => {
    mocks.activate.mockRejectedValue(new Error('activation exploded'));
    const res = await h.post(ACTIVATE_JSON, { token: FULL_ADMIN() });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'activation exploded' });
    expect(mocks.deactivate).not.toHaveBeenCalled();
  });

  it('deactivation throws: the existing 500 with its message', async () => {
    mocks.deactivate.mockRejectedValue(new Error('deactivation exploded'));
    const res = await h.post(DEACTIVATE_JSON, { token: FULL_ADMIN() });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'deactivation exploded' });
    expect(mocks.activate).not.toHaveBeenCalled();
  });
});

describe('failures inside the check', () => {
  it('a rejected request sent twice changes nothing either time, with a new ID each time', async () => {
    allowBoth();
    const first = await h.post(INVALID_JSON, { token: FULL_ADMIN() });
    const second = await h.post(INVALID_JSON, { token: FULL_ADMIN() });
    expectRejection(first);
    expectRejection(second);
    expect(first.body.correlation_id).not.toBe(second.body.correlation_id);
  });

  it('an unexpected validation error: fixed 500, nothing called, no marker in the response or log', async () => {
    allowBoth();
    mocks.parse.mockImplementation(() => { throw new Error('MARKER_parse_explosion_7c1e'); });
    const res = await h.post(ACTIVATE_JSON, { token: FULL_ADMIN() });
    expectNeitherCalled();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'InternalError', message: 'Nothing was changed. The request could not be checked.', correlation_id: res.body.correlation_id });
    expect(res.body.correlation_id).toMatch(UUID_V4);
    expect(res.text).not.toContain('MARKER');
    expect(h.logs.join('\n')).not.toContain('MARKER');
    const line = h.logs.map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .find((l) => l?.event === 'kill_switch.request_check_failed');
    expect(line).toMatchObject({ level: 'error', service: 'launch-safety', outcome: 'failure', correlation_id: res.body.correlation_id });
  });

  it('an unknown action: 500 with the fixed message, and neither function is called (default never deactivates)', async () => {
    allowBoth();
    mocks.parse.mockReturnValue({ action: 'MARKER_unknown_action' });
    const res = await h.post(DEACTIVATE_JSON, { token: FULL_ADMIN() });
    expectNeitherCalled();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Nothing was changed. The kill switch request had an action this server does not handle.' });
    expect(res.text).not.toContain('MARKER');
  });
});

describe('nothing from the caller is echoed by the check', () => {
  it('no marker from the body, a field name, the reason, the query, x-trace-id or another header appears', async () => {
    const res = await h.post(
      '{"activate":"MARKER_BODY_VALUE","MARKER_FIELD_NAME":1,"reason":"MARKER_REASON"}',
      { token: FULL_ADMIN(), query: '?q=MARKER_QUERY', headers: { 'x-trace-id': 'MARKER_TRACE_ID', 'x-other': 'MARKER_HEADER' } },
    );
    // traceMiddleware really ran on this request; otherwise the check below could pass untested.
    expect(h.seen[0].traceId).toBe('MARKER_TRACE_ID');

    expectRejection(res);
    expect(res.text).not.toContain('MARKER');
    const checkLines = h.logs.filter((l) => l.includes('kill_switch.request_'));
    expect(checkLines).toHaveLength(1);
    expect(h.logs.join('\n')).not.toContain('MARKER');

    expect(JSON.parse(checkLines[0])).toEqual({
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
