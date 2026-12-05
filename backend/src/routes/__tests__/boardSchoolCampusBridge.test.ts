jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret', certPrepEnabled: true }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({
  verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: jest.fn() },
}));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));
// Cert prep's services (the REAL certPrepRoutes router runs: its schemas, flag gate, error mapping and enrollment wiring).
const mockStartSession = jest.fn(), mockSubmit = jest.fn(), mockComplete = jest.fn(), mockAward = jest.fn(), mockSnapshot = jest.fn();
jest.mock('../../services/certPrep/certSessionService', () => {
  class CertSessionError extends Error { constructor(message: string, public status: number, public code: string) { super(message); } }
  return {
    startSession: (...a: unknown[]) => mockStartSession(...a), resumeSession: jest.fn(), listSessions: jest.fn(),
    submitResponse: (...a: unknown[]) => mockSubmit(...a), completeSession: (...a: unknown[]) => mockComplete(...a), CertSessionError,
  };
});
jest.mock('../../services/certPrep/certAvailabilityService', () => ({ getCertAvailability: jest.fn() }));
jest.mock('../../services/certPrep/certBlueprintService', () => ({ getCurrentBlueprint: jest.fn() }));
jest.mock('../../services/certPrep/certReadinessService', () => ({ computeReadiness: jest.fn(), recordReadinessSnapshot: (...a: unknown[]) => mockSnapshot(...a) }));
jest.mock('../../services/certPrep/certPointsService', () => ({ awardForCompletedSession: (...a: unknown[]) => mockAward(...a) }));
jest.mock('../../services/certPrep/certEvidenceService', () => ({ getEvidenceMap: jest.fn(), proposeCandidates: jest.fn() }));

import express, { Router } from 'express';
import request from 'supertest';
import { requireParticipant } from '../../middlewares/participantAuth';
import certPrepRoutes from '../certPrepRoutes';
import boardRouter, { setBoardReady } from '../boardRoutes';

/**
 * SE1.5 (CC-20261205-sch1): Campus through the portal bridge, composed in server.ts's order (portal routers before the
 * board router). An RSVP and a post land as the PORTAL's own rows, written by the portal route as the student's own
 * enrollment; a cert prep sitting starts, answers and completes through the real certPrepRoutes.
 */
const rows: Array<{ table: string; enrollment_id: string; body: unknown }> = [];
const portal = Router();
// Stand-ins for participantController's handlers, which write keyed on req.participant.sub exactly like these do
// (handleRsvpOpenHouse: rsvpToOpenHouse(req.participant!.sub, id)). What is under test is who the bridge makes them act as.
portal.post('/api/portal/open-house/:id/rsvp', requireParticipant, (req, res) => {
  rows.push({ table: 'open_house_rsvps', enrollment_id: req.participant!.sub, body: { open_house_id: req.params.id } }); res.json({ ok: true });
});
portal.post('/api/portal/community/posts', requireParticipant, (req, res) => {
  rows.push({ table: 'community_posts', enrollment_id: req.participant!.sub, body: req.body }); res.status(201).json({ id: 'post-1' });
});
const app = express();
app.use(express.json());
app.use(portal);
app.use(certPrepRoutes);
app.use(boardRouter);
app.use((_req, res) => { res.status(401).json({ error: 'stray requireAdmin' }); });

const STUDENT = { email: 'ada@example.com', name: 'Ada', known: false, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [],
  student: { enrollmentId: 'enr-ada', cohortId: 'c1', activeProjectId: null } };
const board = () => { mockVerifyBoard.mockResolvedValue({ email: STUDENT.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(STUDENT); return { Authorization: 'Bearer board.token.x' }; };
const B = '/api/board/school/portal';

beforeEach(() => { jest.clearAllMocks(); rows.length = 0; setBoardReady(true); });

describe('Campus writes are the portal\'s own rows, as the student', () => {
  it('an RSVP is written by the portal route for the student\'s enrollment', async () => {
    await request(app).post(`${B}/api/portal/open-house/oh-12/rsvp`).set(board()).expect(200, { ok: true });
    expect(rows).toEqual([{ table: 'open_house_rsvps', enrollment_id: 'enr-ada', body: { open_house_id: 'oh-12' } }]);
  });

  it('a post is the portal\'s row; a body claiming another enrollment changes nothing about who wrote it', async () => {
    await request(app).post(`${B}/api/portal/community/posts`).set(board()).send({ body: 'Week 2 done', enrollment_id: 'enr-someone-else' }).expect(201);
    expect(rows).toHaveLength(1);
    expect(rows[0].enrollment_id).toBe('enr-ada');
  });
});

describe('cert prep through the real certPrepRoutes', () => {
  it('a sitting starts, takes an answer and completes, every step as the student\'s own enrollment', async () => {
    mockStartSession.mockResolvedValue({ id: 'cs1', items: [{ question_key: 'q1' }] });
    mockSubmit.mockResolvedValue({ correct: true });
    mockComplete.mockResolvedValue({ id: 'cs1', mode: 'practice', domain_results: [], track_id: 't1' });
    mockAward.mockResolvedValue({ awarded: 10 });
    mockSnapshot.mockResolvedValue({ computation: { score: 0.8 } });

    const s = await request(app).post(`${B}/api/portal/cert-prep/sessions`).set(board()).send({ mode: 'practice', item_count: 5, idempotency_key: 'k1' });
    expect(s.status).toBe(201); expect(s.body.id).toBe('cs1');
    expect(mockStartSession).toHaveBeenCalledWith(expect.objectContaining({ enrollmentId: 'enr-ada', mode: 'practice', itemCount: 5, idempotencyKey: 'k1' }));

    const a = await request(app).post(`${B}/api/portal/cert-prep/sessions/cs1/responses`).set(board()).send({ question_key: 'q1', selected_keys: ['b'] });
    expect(a.status).toBe(200); expect(a.body).toEqual({ correct: true });
    expect(mockSubmit).toHaveBeenCalledWith('cs1', 'enr-ada', 'q1', ['b'], { timeMs: undefined });

    const c = await request(app).post(`${B}/api/portal/cert-prep/sessions/cs1/complete`).set(board());
    expect(c.status).toBe(200);
    expect(c.body).toEqual({ session: { id: 'cs1', mode: 'practice', domain_results: [], track_id: 't1' }, points: { awarded: 10 }, readiness: { score: 0.8 } });
    expect(mockComplete).toHaveBeenCalledWith('cs1', 'enr-ada');
    expect(mockAward.mock.calls[0][0]).toBe('enr-ada');
  });

  it('the portal\'s own validation and error codes reach SYNAPSE word for word', async () => {
    const bad = await request(app).post(`${B}/api/portal/cert-prep/sessions`).set(board()).send({ mode: 'cheat' });
    expect(bad.status).toBe(400); expect(bad.body.code).toBe('CERT_BAD_REQUEST');
    const { CertSessionError } = jest.requireMock('../../services/certPrep/certSessionService');
    mockComplete.mockRejectedValueOnce(new CertSessionError('Already completed', 409, 'CERT_ALREADY_COMPLETE'));
    const dup = await request(app).post(`${B}/api/portal/cert-prep/sessions/cs1/complete`).set(board());
    expect(dup.status).toBe(409); expect(dup.body.code).toBe('CERT_ALREADY_COMPLETE');
    expect(mockAward).not.toHaveBeenCalled(); // a retried complete cannot pay twice
  });

  it('Campus routes off the allowlist stay unreachable (cert prep evidence refresh, campus wave)', async () => {
    for (const p of ['/api/portal/cert-prep/evidence/refresh', '/api/portal/campus/wave']) {
      expect([p, (await request(app).post(`${B}${p}`).set(board())).status]).toEqual([p, 404]);
    }
  });
});
