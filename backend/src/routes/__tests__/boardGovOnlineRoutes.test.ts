jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockOnline = jest.fn(), mockOpen = jest.fn(), mockCard = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/govOnline', () => {
  class GovMessageRefused extends Error { constructor(m: string, readonly status: number, readonly errorClass: string) { super(m); this.name = 'GovMessageRefused'; } }
  return { GovMessageRefused, govOnlineFor: (...a: unknown[]) => mockOnline(...a), openGovConversation: (...a: unknown[]) => mockOpen(...a), govCard: (...a: unknown[]) => mockCard(...a) };
});

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { GovMessageRefused } from '../../services/board/govOnline';

/** GV3.2: the gov Online now routes, behind the board sign-in. The rule itself is tested in govOnlineNow.test.ts. */
const app = express();
app.use(express.json());
app.use(router);

const base = { name: 'x', known: true, sections: [], agentDomains: [] as string[], govMember: false, govProjects: [] as string[] };
const INTERN = { ...base, email: 'omolola@gmail.com', isApprover: false, govMember: true };
const as = (who: { email: string }) => { mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const PEER = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', P1 = '11111111-1111-4111-8111-111111111111';

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('GET /api/board/gov/online', () => {
  it('returns the people list (no emails); 401 without sign-in', async () => {
    const people = [{ peerKey: PEER, name: 'Sharath', relation: 'Gov proposals lead', status: 'live', lastSeen: null }];
    mockOnline.mockResolvedValue({ people, emailByPeer: new Map([[PEER, 'sharath@colaberry.com']]) });
    const r = await request(app).get('/api/board/gov/online').set(as(INTERN));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ people });
    expect(JSON.stringify(r.body)).not.toContain('@');
    expect((await request(app).get('/api/board/gov/online')).status).toBe(401);
  });
  it('is not swallowed by /api/board/gov/:projectId routes, and 500 logged on failure', async () => {
    mockOnline.mockRejectedValue(new TypeError('db down'));
    const r = await request(app).get('/api/board/gov/online').set(as(INTERN));
    expect(r.status).toBe(500);
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes('board_gov_online_failed'))).toBe(true);
  });
});

describe('POST /api/board/gov/messages/open', () => {
  it('an intern -> another intern: 403 NotInYourGovList', async () => {
    mockOpen.mockRejectedValue(new GovMessageRefused('You can message only the people in your gov Online now list.', 403, 'NotInYourGovList'));
    const r = await request(app).post('/api/board/gov/messages/open').set(as(INTERN)).send({ peerKey: PEER });
    expect(r.status).toBe(403);
    expect(r.body.error_class).toBe('NotInYourGovList');
  });
  it('opens the room with someone in the list; twice gives the same room', async () => {
    mockOpen.mockResolvedValue({ roomId: 'r1' });
    const a = await request(app).post('/api/board/gov/messages/open').set(as(INTERN)).send({ peerKey: PEER });
    const b = await request(app).post('/api/board/gov/messages/open').set(as(INTERN)).send({ peerKey: PEER });
    expect(a.status).toBe(200); expect(a.body).toEqual({ roomId: 'r1' }); expect(b.body).toEqual(a.body);
    expect(mockOpen.mock.calls[0][1]).toBe(PEER);
  });
  it('400 on a missing, malformed or padded body; nothing opened', async () => {
    for (const body of [{}, { peerKey: 'nope' }, { peerKey: PEER, approve: true }, { peerKey: "x' OR 1=1" }]) {
      expect((await request(app).post('/api/board/gov/messages/open').set(as(INTERN)).send(body)).status).toBe(400);
    }
    expect(mockOpen).not.toHaveBeenCalled();
  });
  it('a portal DmError is a 400 with its message; 409 passes through; anything else 500', async () => {
    mockOpen.mockRejectedValueOnce(Object.assign(new Error('You can only message people in your cohort'), { name: 'DmError' }));
    expect((await request(app).post('/api/board/gov/messages/open').set(as(INTERN)).send({ peerKey: PEER })).status).toBe(400);
    mockOpen.mockRejectedValueOnce(new GovMessageRefused('no account', 409, 'NoPortalAccount'));
    expect((await request(app).post('/api/board/gov/messages/open').set(as(INTERN)).send({ peerKey: PEER })).status).toBe(409);
    mockOpen.mockRejectedValueOnce(new TypeError('boom'));
    expect((await request(app).post('/api/board/gov/messages/open').set(as(INTERN)).send({ peerKey: PEER })).status).toBe(500);
  });
});

describe('GET /api/board/gov/card/:projectId', () => {
  it('a contract card shows its live stage', async () => {
    const card = { projectId: P1, title: 'TxDOT Grants', stage: 'in_build', stageLabel: 'In build: the proposal is being written', daysLeft: 4 };
    mockCard.mockResolvedValue(card);
    const r = await request(app).get(`/api/board/gov/card/${P1}`).set(as(INTERN));
    expect(r.status).toBe(200); expect(r.body).toEqual(card);
  });
  it('404 for a contract not on my board, or a bad id (nothing read)', async () => {
    mockCard.mockResolvedValue(null);
    expect((await request(app).get(`/api/board/gov/card/${P1}`).set(as(INTERN))).status).toBe(404);
    mockCard.mockClear();
    expect((await request(app).get('/api/board/gov/card/not-a-uuid').set(as(INTERN))).status).toBe(404);
    expect(mockCard).not.toHaveBeenCalled();
  });
  it('500 logged when the contract list cannot be read', async () => {
    mockCard.mockRejectedValue(new TypeError('db'));
    expect((await request(app).get(`/api/board/gov/card/${P1}`).set(as(INTERN))).status).toBe(500);
  });
});
