jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(),
  verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: jest.fn() } }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));

import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { setLibraryReady } from '../../boot/libraryBoot';
import { ErrorOut } from '../board/boardLibrarySchemas';
import { LIBRARY_RATE_LIMIT, libraryRateLimitMax } from '../board/boardLibraryRoutes';

/**
 * SYNAPSE Tool Standard gap G7 (2026-12-03, CC-20261201-hn2n): at most LIBRARY_RATE_LIMIT Library requests a minute per
 * board session, through the REAL board router. The Library is set not-ready, so every counted request is answered by
 * libraryContext's 503 without a database; the limiter counts every request, whatever its answer, and runs first.
 */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const ME = { email: 'emma@example.test', name: 'N', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [] };
let session = 0;
/** A new board session for each test, so counts never carry over. */
const signedIn = () => {
  const sessionId = `rate-${++session}`;
  mockVerifyBoard.mockResolvedValue({ email: ME.email, sessionId });
  mockIdentity.mockResolvedValue(ME);
  return { Authorization: 'Bearer board.token.x' };
};
const LIB = '/api/board/library/me';
const TRACK = '/api/board/track/library/44444444-4444-4444-8444-444444444444';
const burst = async (url: string, n: number, auth: Record<string, string>) => {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await request(app).get(url).set(auth)).status);
  return out;
};

let spies: jest.SpyInstance[] = [];
const saved = process.env.BOARD_LIBRARY_RATE_LIMIT;
beforeEach(() => {
  jest.clearAllMocks(); setBoardReady(true); setLibraryReady(false);
  delete process.env.BOARD_LIBRARY_RATE_LIMIT;
  spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => spies.forEach((s) => s.mockRestore()));
afterAll(() => { if (saved === undefined) delete process.env.BOARD_LIBRARY_RATE_LIMIT; else process.env.BOARD_LIBRARY_RATE_LIMIT = saved; setLibraryReady(true); });

describe('G7: the per-minute Library limit, per board session', () => {
  it(`allows ${LIBRARY_RATE_LIMIT} requests, then the next is 429 TooFast in the ErrorOut shape with a correlation id and one log line`, async () => {
    const auth = signedIn();
    const statuses = await burst(LIB, LIBRARY_RATE_LIMIT, auth);
    expect(statuses.every((s) => s === 503)).toBe(true);
    const cid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const r = await request(app).get(LIB).set(auth).set('X-Correlation-ID', cid);
    expect([r.status, r.body.error_class]).toEqual([429, 'TooFast']);
    expect(ErrorOut.safeParse(r.body).success).toBe(true);
    expect([r.body.correlationId, r.headers['x-correlation-id']]).toEqual([cid, cid]);
    const lines = spies[1].mock.calls.map((c) => JSON.parse(String(c[0]))).filter((l) => l.event === 'board_library_too_fast');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'warn', outcome: 'failure', error_class: 'TooFast', correlation_id: cid, context: { limit: LIBRARY_RATE_LIMIT } });
    expect(JSON.stringify(lines[0])).not.toContain(ME.email);
  });

  it('a second session is unaffected, and a non-Library path is never limited', async () => {
    process.env.BOARD_LIBRARY_RATE_LIMIT = '3';
    const first = signedIn();
    expect(await burst(LIB, 4, first)).toEqual([503, 503, 503, 429]);
    expect(await burst('/api/board/me', 5, first)).toEqual([200, 200, 200, 200, 200]);
    const second = signedIn();
    expect(await burst(LIB, 1, second)).toEqual([503]);
  });

  it('the Library tracker shares the same count (it is a Library route)', async () => {
    process.env.BOARD_LIBRARY_RATE_LIMIT = '2';
    const auth = signedIn();
    expect(await burst(TRACK, 1, auth)).toEqual([503]);
    expect(await burst(LIB, 1, auth)).toEqual([503]);
    const r = await request(app).get(TRACK).set(auth);
    expect([r.status, r.body.error_class]).toEqual([429, 'TooFast']);
  });

  it('a request that is not signed in is refused by sign-in first and never counted', async () => {
    process.env.BOARD_LIBRARY_RATE_LIMIT = '1';
    mockVerifyBoard.mockResolvedValue(null);
    const statuses = await burst(LIB, 3, {});
    expect(statuses.every((s) => s === 401)).toBe(true);
  });

  it('the override is used only when it is a positive whole number', () => {
    for (const [set, want] of [['500', 500], ['0', LIBRARY_RATE_LIMIT], ['-4', LIBRARY_RATE_LIMIT], ['2.5', LIBRARY_RATE_LIMIT], ['lots', LIBRARY_RATE_LIMIT]] as const) {
      process.env.BOARD_LIBRARY_RATE_LIMIT = set;
      expect(libraryRateLimitMax()).toBe(want);
    }
  });

  it('boardRoutes mounts the limit after sign-in and before the tracker router', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'boardRoutes.ts'), 'utf8');
    const at = (s: string) => src.indexOf(s);
    const mount = "router.use(['/api/board/library', '/api/board/track/library'], libraryRateLimit);";
    expect(at(mount)).toBeGreaterThan(at("router.use('/api/board', whenReady, requireBoard);"));
    expect(at(mount)).toBeLessThan(at('router.use(trackRoutes);'));
    expect(at(mount)).toBeLessThan(at('router.use(libraryRoutes);'));
  });
});
