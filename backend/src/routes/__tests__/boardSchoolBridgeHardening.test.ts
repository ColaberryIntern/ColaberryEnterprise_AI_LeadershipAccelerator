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

import express, { Router } from 'express';
import request from 'supertest';
import { traceMiddleware } from '../../middlewares/traceMiddleware';
import { requireParticipant } from '../../middlewares/participantAuth';
import { handleCompleteCard } from '../../controllers/timelineController';
import boardRouter, { setBoardReady } from '../boardRoutes';

/**
 * SE1.8 checkpoint (CC-20261205-sch1), break list B1 + B2, composed like server.ts: traceMiddleware runs globally BEFORE
 * the portal routers, so the bridge's re-dispatch passes through it a second time.
 */
const seenTrace: string[] = [];
const portal = Router();
portal.get('/api/portal/classroom', requireParticipant, (req, res) => { seenTrace.push(String(req.traceId)); res.json({ ok: true }); });
portal.post('/api/portal/classroom/cards/:cardId/complete', requireParticipant, handleCompleteCard);
const app = express();
app.use(traceMiddleware);
const passes: string[] = []; // the trace id on EVERY pass through the global stack (the bridge makes a second one)
app.use((req, _res, next) => { passes.push(String(req.traceId)); next(); });
app.use(express.json());
app.use(portal);
app.use(boardRouter);
app.use((_req, res) => { res.status(401).json({ error: 'stray requireAdmin' }); });

const STUDENT = { email: 'ada@example.com', name: 'Ada', known: false, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [],
  student: { enrollmentId: 'enr-ada', cohortId: 'c1', activeProjectId: null } };
const board = () => { mockVerifyBoard.mockResolvedValue({ email: STUDENT.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(STUDENT); return { Authorization: 'Bearer board.token.x' }; };
const B = '/api/board/school/portal';

beforeEach(() => { jest.clearAllMocks(); seenTrace.length = 0; passes.length = 0; setBoardReady(true); });

describe('B2: one trace id end to end through the bridge', () => {
  it('the portal handler sees the SAME trace id the response carries (the second traceMiddleware pass does not mint a new one)', async () => {
    const r = await request(app).get(`${B}/api/portal/classroom`).set(board()).expect(200);
    expect(passes).toHaveLength(2); // the board's pass, then the bridged portal pass
    expect(new Set(passes).size).toBe(1); // ...with ONE trace id
    expect(seenTrace).toEqual([passes[0]]);
    expect(r.headers['x-trace-id']).toBe(passes[0]);
  });
  it('an inbound x-trace-id from SYNAPSE is kept all the way through', async () => {
    await request(app).get(`${B}/api/portal/classroom`).set({ ...board(), 'x-trace-id': 'synapse-trace-1' }).expect(200);
    expect(seenTrace).toEqual(['synapse-trace-1']);
  });
});

describe('B1: what the portal itself answers for a card that is missing or not the student\'s program (recorded, not changed)', () => {
  it('a missing card: the portal\'s own error surfaces unchanged through the bridge (no bridge-added reach, no leak of the message)', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockOnCardCompleted.mockRejectedValueOnce(new Error('card 00000000-0000-4000-8000-00000000dead not found'));
    const r = await request(app).post(`${B}/api/portal/classroom/cards/dead/complete`).set(board()).send({});
    // Recorded behavior (PRE-EXISTING on the website, break list B1): the portal answers 500 for a missing card.
    expect(r.status).toBe(500);
    expect(mockOnCardCompleted).toHaveBeenCalledWith('enr-ada', 'dead');
    spy.mockRestore();
  });
  it('another program\'s card: the portal calls onCardCompleted for THE STUDENT ONLY; whether it completes is the portal\'s rule', async () => {
    mockOnCardCompleted.mockResolvedValueOnce({ completed: true });
    await request(app).post(`${B}/api/portal/classroom/cards/other-program-card/complete`).set(board()).send({});
    expect(mockOnCardCompleted.mock.calls[0][0]).toBe('enr-ada'); // never another enrollment, whatever the card
  });
});
