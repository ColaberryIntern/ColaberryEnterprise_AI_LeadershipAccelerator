import type { Request, Response, NextFunction } from 'express';

const verifyMagicLink = jest.fn();
const recordSignInLinkUse = jest.fn();
const recordSignInLinkInvalid = jest.fn();
jest.mock('../../services/participantService', () => ({
  ...jest.requireActual('../../services/participantService'),
  verifyMagicLink: (...a: unknown[]) => verifyMagicLink(...a),
}));
jest.mock('../../services/signInLinkEvents', () => ({
  recordSignInLinkUse: (...a: unknown[]) => recordSignInLinkUse(...a),
  recordSignInLinkInvalid: (...a: unknown[]) => recordSignInLinkInvalid(...a),
}));

import { handleVerifyMagicLink } from '../participantController';

/**
 * C106: GET /api/portal/verify counts what happened to the link, on the server, without changing the response.
 * The recorder is mocked here (its own SQL is tested in signInLinkEvents.test.ts); this pins the wiring: which outcome
 * is recorded, that the token never reaches the recorder, and that the response is the same as before.
 */
const TOKEN = 'not-a-real-link-token-c106';
const run = async (query: Record<string, unknown>, post?: { body?: unknown }, headers: Record<string, string> = {}) => {
  const status = jest.fn().mockReturnThis();
  const json = jest.fn().mockReturnThis();
  const setHeader = jest.fn();
  const next = jest.fn();
  const header = (name: string) => headers[name.toLowerCase()];
  const req = post ? { method: 'POST', body: post.body, query, header } : { method: 'GET', query, header };
  await handleVerifyMagicLink(req as unknown as Request, { status, json, setHeader } as unknown as Response, next as unknown as NextFunction);
  return { status, json, setHeader, next };
};

beforeEach(() => {
  jest.clearAllMocks();
  recordSignInLinkUse.mockResolvedValue(undefined);
  recordSignInLinkInvalid.mockResolvedValue(undefined);
});

describe('handleVerifyMagicLink records link use (C106)', () => {
  it('a valid link: one use recorded for that enrollment, and the session is returned unchanged', async () => {
    const result = { jwt: 'j.w.t', enrollment: { id: 'e1', email: 'a@b.co' } };
    verifyMagicLink.mockResolvedValue(result);
    const r = await run({ token: TOKEN });
    expect(recordSignInLinkUse).toHaveBeenCalledWith('e1');
    expect(recordSignInLinkInvalid).not.toHaveBeenCalled();
    expect(r.json).toHaveBeenCalledWith(result);
    expect(r.status).not.toHaveBeenCalled();
  });

  it('an invalid or expired link: counted as invalid, and the same 401 as before', async () => {
    verifyMagicLink.mockResolvedValue(null);
    const r = await run({ token: TOKEN });
    expect(recordSignInLinkInvalid).toHaveBeenCalledTimes(1);
    expect(recordSignInLinkUse).not.toHaveBeenCalled();
    expect(r.status).toHaveBeenCalledWith(401);
    expect(r.json).toHaveBeenCalledWith({ error: 'This link has been used or has ended. Send me a new one.' });
  });

  it('no token: 400 and nothing recorded (not a link at all)', async () => {
    const r = await run({});
    expect(r.status).toHaveBeenCalledWith(400);
    expect(recordSignInLinkUse).not.toHaveBeenCalled();
    expect(recordSignInLinkInvalid).not.toHaveBeenCalled();
    expect(verifyMagicLink).not.toHaveBeenCalled();
  });

  it('the token value never reaches the recorder', async () => {
    verifyMagicLink.mockResolvedValue({ jwt: 'j', enrollment: { id: 'e1' } });
    await run({ token: TOKEN });
    verifyMagicLink.mockResolvedValue(null);
    await run({ token: TOKEN });
    const args = JSON.stringify([...recordSignInLinkUse.mock.calls, ...recordSignInLinkInvalid.mock.calls]);
    expect(args).not.toContain(TOKEN);
  });
});

describe('SC8.3a: POST /api/portal/verify { token } shares the handler (the portal page\'s "Sign in" button)', () => {
  it('a valid link POSTed: the token comes from the body, one use is recorded, the session is returned', async () => {
    const result = { jwt: 'j.w.t', enrollment: { id: 'e1', email: 'a@b.co' } };
    verifyMagicLink.mockResolvedValue(result);
    const r = await run({}, { body: { token: TOKEN } });
    expect(verifyMagicLink).toHaveBeenCalledWith(TOKEN);
    expect(recordSignInLinkUse).toHaveBeenCalledTimes(1);
    expect(r.json).toHaveBeenCalledWith(result);
  });

  it('a POST reads only the body: a token in the query is ignored (400), nothing counted', async () => {
    const r = await run({ token: TOKEN }, { body: {} });
    expect(r.status).toHaveBeenCalledWith(400);
    expect(verifyMagicLink).not.toHaveBeenCalled();
    expect(recordSignInLinkInvalid).not.toHaveBeenCalled();
  });

  it('a non-string token in the body is no token (400)', async () => {
    const r = await run({}, { body: { token: ['x'] } });
    expect(r.status).toHaveBeenCalledWith(400);
    expect(verifyMagicLink).not.toHaveBeenCalled();
  });

  it('Zod boundary: a repeated query token (array), an oversized token and a missing body are all 400', async () => {
    for (const r of [await run({ token: [TOKEN, TOKEN] }), await run({}, { body: { token: 'x'.repeat(201) } }), await run({}, { body: undefined })]) {
      expect(r.status).toHaveBeenCalledWith(400);
      expect(r.json).toHaveBeenCalledWith({ error: 'Token is required' });
    }
    expect(verifyMagicLink).not.toHaveBeenCalled();
  });

  it('a used link POSTed: one refusal counted, 401 with the used-or-ended sentence', async () => {
    verifyMagicLink.mockResolvedValue(null);
    const r = await run({}, { body: { token: TOKEN } });
    expect(recordSignInLinkInvalid).toHaveBeenCalledTimes(1);
    expect(r.status).toHaveBeenCalledWith(401);
    expect(r.json).toHaveBeenCalledWith({ error: 'This link has been used or has ended. Send me a new one.' });
  });

  it('the route is registered for both verbs on the same handler', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'routes', 'participantRoutes.ts'), 'utf8') as string;
    expect(src).toMatch(/router\.get\('\/api\/portal\/verify', handleVerifyMagicLink\);/);
    expect(src).toMatch(/router\.post\('\/api\/portal\/verify', handleVerifyMagicLink\);/);
  });
});

describe('NF-6: every verify logs one line with the correlation id, never the token', () => {
  const VALID = '356ae2f5-0000-4000-8000-000000000000';
  const verifyLines = (spy: jest.SpyInstance) => spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"portal_sign_in_link_verify"'));

  it("a POSTed sign-in logs success with the caller's X-Correlation-ID and echoes it", async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    verifyMagicLink.mockResolvedValue({ jwt: 'j', enrollment: { id: 'e1' } });
    const r = await run({}, { body: { token: VALID } }, { 'x-correlation-id': 'corr-sc85-0001' });
    const lines = verifyLines(log);
    log.mockRestore();
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0]);
    expect(line).toMatchObject({ correlation_id: 'corr-sc85-0001', outcome: 'success', service: 'backend', context: { method: 'POST', enrollment_id: 'e1' } });
    expect(lines[0]).not.toContain(VALID);
    expect(r.setHeader).toHaveBeenCalledWith('X-Correlation-ID', 'corr-sc85-0001');
  });

  it('a refused link logs failure at warn with a minted id when the header is missing or unsafe', async () => {
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    verifyMagicLink.mockResolvedValue(null);
    await run({}, { body: { token: VALID } }, { 'x-correlation-id': 'bad id; drop' });
    const lines = verifyLines(log);
    log.mockRestore();
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0]);
    expect(line.outcome).toBe('failure');
    expect(line.level).toBe('warn');
    expect(line.error_class).toBe('SignInLinkUsedOrEnded');
    expect(line.correlation_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(lines[0]).not.toContain(VALID);
  });

  it('a thrown lookup error is logged with its class and the correlation id, then passed on', async () => {
    const log = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    verifyMagicLink.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const r = await run({}, { body: { token: VALID } }, { 'x-correlation-id': 'corr-sc85-throw-01' });
    const lines = verifyLines(log);
    log.mockRestore();
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ correlation_id: 'corr-sc85-throw-01', outcome: 'failure', error_class: 'SequelizeConnectionError' });
    expect(r.next).toHaveBeenCalledTimes(1);
  });
});
