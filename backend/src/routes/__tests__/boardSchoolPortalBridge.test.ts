jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({
  verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: jest.fn() },
}));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));
const mockOnCardCompleted = jest.fn();
jest.mock('../../services/timeline/timelineFlag', () => ({ isTimelineEngineEnabled: () => true }));
jest.mock('../../services/timeline/timelineService', () => ({ initProgress: jest.fn(), getFeed: jest.fn() }));
jest.mock('../../services/progression/progressionService', () => ({ getProgressionSummary: jest.fn(), onCardCompleted: (...a: unknown[]) => mockOnCardCompleted(...a) }));

import fs from 'fs';
import path from 'path';
import express, { Router } from 'express';
import multer from 'multer';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { requireParticipant } from '../../middlewares/participantAuth';
import { handleCompleteCard } from '../../controllers/timelineController';
import boardRouter, { setBoardReady } from '../boardRoutes';

/**
 * SE1.2 (CC-20261205-sch1): the SYNAPSE School portal bridge, composed in server.ts's order (importing server.ts would boot
 * the whole process): express.json, then the portal routers (real requireParticipant), then the REAL board router (real
 * requireBoard mount, bridge right after it), then a stand-in for adminRoutes' stray requireAdmin guards.
 */
const seen: Array<{ path: string; sub: string; read_only?: boolean; query: unknown; body: unknown; auth: string }> = [];
const portal = Router();
const note = (req: express.Request) => seen.push({ path: req.path, sub: req.participant!.sub, read_only: req.participant!.read_only, query: req.query, body: req.body, auth: String(req.headers.authorization) });
portal.get('/api/portal/classroom', requireParticipant, (req, res) => { note(req); res.json({ feed: 'ok' }); });
// The REAL portal handler (timelineController.handleCompleteCard), services mocked: the bridge must reach it as the student.
portal.post('/api/portal/classroom/cards/:cardId/complete', requireParticipant, (req, _res, next) => { note(req); next(); }, handleCompleteCard);
portal.post('/api/portal/runtime/cards/:cardId/certificate', requireParticipant, multer({ storage: multer.memoryStorage() }).single('file'), (req, res) => {
  note(req); res.json({ bytes: req.file?.size ?? 0, name: req.file?.originalname });
});
portal.get('/api/portal/classroom/week/:weekNum', requireParticipant, (_req, _res, next) => next()); // a handler that does not answer
portal.post('/api/portal/handoff', requireParticipant, (_req, res) => { res.json({ minted: 'phone session' }); });

const app = express();
app.use(express.json());
app.use(portal);
app.use(boardRouter);
app.use((_req, res) => { res.status(401).json({ error: 'stray requireAdmin' }); });

const STUDENT = { email: 'ada@example.com', name: 'Ada', known: false, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [],
  student: { enrollmentId: 'enr-ada', cohortId: 'c1', activeProjectId: null } };
const board = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer board.token.x' }; };

beforeEach(() => { jest.clearAllMocks(); seen.length = 0; setBoardReady(true); });

describe('the bridge runs the portal\'s own route as the student', () => {
  it('GET reaches the portal handler as the student\'s own enrollment, with the query string intact', async () => {
    const r = await request(app).get('/api/board/school/portal/api/portal/classroom?week=3&x=a%20b').set(board(STUDENT));
    expect(r.status).toBe(200); expect(r.body).toEqual({ feed: 'ok' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ path: '/api/portal/classroom', sub: 'enr-ada', query: { week: '3', x: 'a b' } });
    expect(seen[0].read_only).toBeUndefined();
    const tok = jwt.verify(seen[0].auth.slice(7), 'test-secret') as any;
    expect(tok).toMatchObject({ sub: 'enr-ada', email: 'ada@example.com', cohort_id: 'c1', role: 'participant' });
    expect(tok.exp - tok.iat).toBe(300); // 5 minutes
  });

  it("completing a card runs the REAL portal handler, which calls onCardCompleted for the student's own enrollment", async () => {
    mockOnCardCompleted.mockResolvedValue({ completed: true, cardId: 'c-9' });
    const r = await request(app).post('/api/board/school/portal/api/portal/classroom/cards/c-9/complete').set(board(STUDENT)).send({ source: 'synapse' });
    expect(r.status).toBe(200); expect(r.body).toEqual({ completed: true, cardId: 'c-9' });
    expect(mockOnCardCompleted).toHaveBeenCalledWith('enr-ada', 'c-9');
    expect(seen[0].body).toEqual({ source: 'synapse' });
  });

  it("the portal's 75% watch gate (422) reaches SYNAPSE exactly as the website gets it", async () => {
    mockOnCardCompleted.mockRejectedValue(Object.assign(new Error('Watch at least 75% of the video first.'), { status: 422, code: 'watch_requirement', watched_pct: 40, required_pct: 75 }));
    const r = await request(app).post('/api/board/school/portal/api/portal/classroom/cards/c-9/complete').set(board(STUDENT));
    expect(r.status).toBe(422);
    expect(r.body).toEqual({ error: 'Watch at least 75% of the video first.', code: 'watch_requirement', watched_pct: 40, required_pct: 75 });
  });

  it('a multipart upload (certificate) arrives intact through the bridge', async () => {
    const r = await request(app).post('/api/board/school/portal/api/portal/runtime/cards/c-9/certificate').set(board(STUDENT))
      .attach('file', Buffer.from('%PDF-1.4 certificate'), 'cert.pdf');
    expect(r.status).toBe(200); expect(r.body).toEqual({ bytes: 20, name: 'cert.pdf' });
  });
});

describe('server.ts composition the bridge relies on', () => {
  it('every bridged portal router is mounted BEFORE boardRoutes, and boardRoutes before adminRoutes', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.ts'), 'utf8');
    const at = (s: string) => { const i = src.indexOf(s); expect([s, i > 0]).toEqual([s, true]); return i; };
    const board = at('app.use(boardRoutes)');
    expect(at('mountLearnerPortalRoutes(app)')).toBeLessThan(board); // participantRoutes (incl. sbp, cert prep), campus
    expect(at('app.use(communityRoomsRoutes)')).toBeLessThan(board);
    expect(board).toBeLessThan(at('app.use(adminRoutes)'));
    expect(at('app.use(express.json(')).toBeLessThan(board);
  });
});

describe('the bridge refuses', () => {
  it('a board session that is not an entitled student: 401 access_ended, and the portal never runs', async () => {
    const r = await request(app).get('/api/board/school/portal/api/portal/classroom').set(board({ ...STUDENT, student: undefined, known: true }));
    expect(r.status).toBe(401); expect(r.body.reason).toBe('access_ended'); expect(seen).toEqual([]);
  });
  it('no board token at all: 401 from requireBoard', async () => {
    expect((await request(app).get('/api/board/school/portal/api/portal/classroom')).status).toBe(401);
  });
  it('routes off the allowlist, credential-minting routes and encoded traversal: 404, portal never runs', async () => {
    for (const [m, p] of [['post', '/api/portal/handoff'], ['get', '/api/portal/billing'], ['get', '/api/portal/runtime/cards/..%2f..%2fbilling/watch'],
      ['post', '/api/portal/synapse/handoff/00000001-0000-4000-8000-000000000000'], ['get', '/API/portal/classroom']] as const) {
      const r = await (request(app) as any)[m](`/api/board/school/portal${p}`).set(board(STUDENT));
      expect([p, r.status]).toEqual([p, 404]);
    }
    expect(seen).toEqual([]);
  });
  it('a portal handler that does not answer gets the board\'s own 404, never the stray admin 401 (which SYNAPSE would read as signed out)', async () => {
    const r = await request(app).get('/api/board/school/portal/api/portal/classroom/week/9').set(board(STUDENT));
    expect(r.status).toBe(404); expect(r.body.error_class).toBe('NotAnswered');
  });
  it('the board\'s own routes after the bridge still work (no req.url leak)', async () => {
    await request(app).get('/api/board/school/portal/api/portal/classroom').set(board(STUDENT)).expect(200);
    expect((await request(app).get('/api/board/nope').set(board(STUDENT))).status).toBe(404);
  });
});
