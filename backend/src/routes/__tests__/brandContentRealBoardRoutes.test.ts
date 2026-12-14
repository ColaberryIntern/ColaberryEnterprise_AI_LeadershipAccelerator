/**
 * BE2.1: the board's brand-engine queue is behind BRAND_CONTENT_ENGINE_ENABLED, proved on the REAL
 * boardRoutes module (only sign-in is mocked, as in the other board route tests). boardRoutes reads
 * the flag once at import, so each case loads a fresh copy inside jest.isolateModules.
 */
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));

import express from 'express';
import request from 'supertest';

jest.setTimeout(180000);

const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const QUEUE = '/api/board/brand-engine/queue';
const ALI = { email: 'ali@colaberry.com', name: 'Ali', known: true, isApprover: true, sections: [], agentDomains: [], govMember: false, govProjects: [] };

function loadBoard(flag: string | undefined): { app: express.Express; logs: string[] } {
  if (flag === undefined) delete process.env.BRAND_CONTENT_ENGINE_ENABLED;
  else process.env.BRAND_CONTENT_ENGINE_ENABLED = flag;
  const logs: string[] = [];
  const spy = jest.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { logs.push(String(a[0])); });
  let mod: { default: express.Router; setBoardReady: (v: boolean) => void } | undefined;
  try {
    jest.isolateModules(() => { mod = require('../boardRoutes'); }); // eslint-disable-line @typescript-eslint/no-var-requires
  } finally { spy.mockRestore(); }
  mod!.setBoardReady(true);
  const app = express();
  app.use(express.json());
  app.use(mod!.default);
  return { app, logs };
}

const signedIn = () => {
  mockVerifyBoard.mockResolvedValue({ email: ALI.email, sessionId: 's1' });
  mockIdentity.mockResolvedValue(ALI);
  return { Authorization: 'Bearer b.t.x' };
};
const boardDisabled = (logs: string[]) => logs.filter((l) => l.includes('"brand_content_engine"') && l.includes('"board_routes"'));

afterAll(() => { delete process.env.BRAND_CONTENT_ENGINE_ENABLED; });
beforeEach(() => { jest.clearAllMocks(); });

it('flag off: a signed-in board user gets the board\'s 404, no token gets 401, and boot logs one board disabled line', async () => {
  const { app, logs } = loadBoard(undefined);
  expect((await request(app).get(`${QUEUE}?brandId=${BRAND}`).set(signedIn())).status).toBe(404);
  expect((await request(app).post(`${QUEUE}/5b0a4a51-1b1f-4c0e-9d0e-2a4f6f1d9e10/approve?brandId=${BRAND}`).set(signedIn()).send({ revision: 1 })).status).toBe(404);
  expect((await request(app).get(`${QUEUE}?brandId=${BRAND}`)).status).toBe(401);
  // BE2.3: SYNAPSE hides its Brand tab on this 404 (brandwire.js), so engine off = no tab for anyone.
  expect((await request(app).get('/api/board/brand-engine/brands').set(signedIn())).status).toBe(404);
  expect(boardDisabled(logs)).toHaveLength(1);
});

it('flag on: the route is mounted behind board sign-in (a bad brandId reaches it: 400; no token: 401)', async () => {
  const { app, logs } = loadBoard('true');
  const r = await request(app).get(`${QUEUE}?brandId=not-a-uuid`).set(signedIn());
  expect(r.status).toBe(400);
  expect((await request(app).get(`${QUEUE}?brandId=${BRAND}`)).status).toBe(401);
  expect((await request(app).get('/api/board/brand-engine/brands')).status).toBe(401);
  expect(boardDisabled(logs)).toHaveLength(0);
});

it('boardRoutes.ts mounts it after requireBoard and before the Library routers (which end with their own 404)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'boardRoutes.ts'), 'utf8') as string;
  const at = src.indexOf('\nmountBrandContentBoard(router);');
  expect(at).toBeGreaterThan(src.indexOf("router.use('/api/board', whenReady, requireBoard);"));
  expect(at).toBeLessThan(src.indexOf('router.use(libraryRoutes);'));
  expect(at).toBeLessThan(src.indexOf("router.use('/api/board', (_req, res) => { res.status(404)"));
});
