jest.mock('../../services/weeklyLive/liveStatus/liveStatus', () => ({ ...jest.requireActual('../../services/weeklyLive/liveStatus/liveStatus'), getLiveStatus: jest.fn() }));
jest.mock('../../services/weeklyLive/moments/moments', () => ({ ...jest.requireActual('../../services/weeklyLive/moments/moments'), markMoment: jest.fn(), listMoments: jest.fn() }));
jest.mock('../../services/weeklyLive/liveStatus/liveQuestions', () => ({ ...jest.requireActual('../../services/weeklyLive/liveStatus/liveQuestions'), answerPrivateQuestion: jest.fn(), answerChatEscalation: jest.fn() }));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { mintKitToken } from '../../services/classKit/kitToken';
import { GuestError } from '../../services/sessionGuestService';
import { getLiveStatus } from '../../services/weeklyLive/liveStatus/liveStatus';
import { answerChatEscalation, answerPrivateQuestion, QuestionError } from '../../services/weeklyLive/liveStatus/liveQuestions';
import { listMoments, markMoment } from '../../services/weeklyLive/moments/moments';
import router from '../weeklyLivePlanRoutes';

/** WL5 Live tab routes: full administrators only; the presenter's moment route takes this session's kit token. */
const SID = '5b8a95b7-1a88-42d5-b257-fd786d071f6e'; const OTHER = '7b8a95b7-1a88-42d5-b257-fd786d071f6e'; const QID = '8b8a95b7-1a88-42d5-b257-fd786d071f6e';
const app = express(); app.use(express.json()); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const go = (m: 'get' | 'post', p: string, body: object = {}, auth: string | null = bearer()) => { let r = request(app)[m](p); if (auth) r = r.set('Authorization', auth); return m === 'post' ? r.send(body) : r; };
const MOMENT = { id: QID, kind: 'clip', at: '2026-12-14T00:40:00.000Z', slideIndex: 3, slideTitle: 'The 2 AM test', note: null, by: 'a@example.com' };
const STATUS = {
  session: { id: SID, title: 'T', date: '2026-12-14', start: '18:30', end: '19:30', status: 'live', meetingLink: 'https://colaberry.zoom.us/j/1', zoomMeetingId: '1' },
  state: 'live', checkedIn: 3, waiting: 0, slide: { index: 3, number: 4, title: 'x', phase: 'status', follow: null, nextTitle: 'y', updatedAt: '2026-12-14T00:40:00.000Z' }, slides: 16,
  pulse: { here: 1, building: 1, stuck: 1, finished: 0 }, escalations: [], questions: [{ id: QID, content: 'q', askedBy: 'Guest', askedAt: '2026-12-14T00:40:00.000Z' }],
  moments: [MOMENT], recording: { state: 'unknown', reason: 'r' }, serverTime: '2026-12-14T00:40:00.000Z',
};
const ADMIN: ['get' | 'post', string, object][] = [
  ['get', `/api/admin/live/sessions/${SID}/status`, {}], ['get', `/api/admin/live/sessions/${SID}/moments`, {}], ['post', `/api/admin/live/sessions/${SID}/moments`, { kind: 'quote' }],
  ['post', `/api/admin/live/sessions/${SID}/questions/${QID}/answer`, { text: 'Yes' }], ['post', `/api/admin/live/sessions/${SID}/escalations/${QID}/answer`, { choice: 0 }],
];

beforeEach(() => {
  jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => undefined);
  (getLiveStatus as jest.Mock).mockResolvedValue(STATUS); (listMoments as jest.Mock).mockResolvedValue([MOMENT]);
  (markMoment as jest.Mock).mockResolvedValue({ moment: MOMENT, deduped: false });
  (answerPrivateQuestion as jest.Mock).mockResolvedValue({ posted: true }); (answerChatEscalation as jest.Mock).mockResolvedValue({ posted: true });
});

it.each(ADMIN)('%s %s: 401 without a login, 403 for every scoped role and for sales', async (m, p, body) => {
  expect((await go(m, p, body, null)).status).toBe(401);
  for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) expect([mgmt_role, (await go(m, p, body, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
  expect((await go(m, p, body, bearer({ role: 'sales' }))).status).toBe(403);
  expect(markMoment).not.toHaveBeenCalled(); expect(answerPrivateQuestion).not.toHaveBeenCalled(); expect(answerChatEscalation).not.toHaveBeenCalled();
});

it('an admin reads the room and its moments, newest first as the service gives them', async () => {
  const r = await go('get', ADMIN[0][1]);
  expect(r.status).toBe(200); expect(r.body.checkedIn).toBe(3);
  expect((await go('get', ADMIN[1][1])).body).toEqual({ moments: [MOMENT] });
});

it('a moment from the Live tab records who marked it; a repeat inside 2 seconds answers 200 deduped', async () => {
  expect((await go('post', ADMIN[2][1], { kind: 'quote', note: 'great line' })).status).toBe(201);
  expect(markMoment).toHaveBeenCalledWith(SID, { kind: 'quote', note: 'great line', by: 'a@example.com' });
  (markMoment as jest.Mock).mockResolvedValueOnce({ moment: MOMENT, deduped: true });
  const again = await go('post', ADMIN[2][1], { kind: 'quote' });
  expect([again.status, again.body.deduped]).toEqual([200, true]);
});

describe('the presenter window (M)', () => {
  const portal = (sid: string, t?: string) => `/api/portal/sessions/${sid}/moments${t ? `?t=${encodeURIComponent(t)}` : ''}`;
  it('saves with this session\'s kit token, as "presenter window"', async () => {
    const r = await go('post', portal(SID, mintKitToken(SID)), { kind: 'clip', slideIndex: 3 }, null);
    expect(r.status).toBe(201);
    expect(markMoment).toHaveBeenCalledWith(SID, { kind: 'clip', slideIndex: 3, by: 'presenter window' });
  });
  it('a missing, forged or other-session token is 401', async () => {
    expect((await go('post', portal(SID), { kind: 'clip' }, null)).status).toBe(401);
    expect((await go('post', portal(SID, 'not-a-token'), { kind: 'clip' }, null)).status).toBe(401);
    expect((await go('post', portal(SID, mintKitToken(OTHER)), { kind: 'clip' }, null)).status).toBe(401);
    expect((await go('post', portal(SID, jwt.sign({ typ: 'kit', sid: SID, scope: 'deck' }, 'wrong-secret')), { kind: 'clip' }, null)).status).toBe(401);
    expect(markMoment).not.toHaveBeenCalled();
  });
  it('a scoped staff login without a token is 403; a full administrator is allowed', async () => {
    expect((await go('post', portal(SID), { kind: 'clip' }, bearer({ mgmt_role: MGMT_ROLES.find((r) => r !== 'owner' && r !== 'admin') }))).status).toBe(403);
    expect((await go('post', portal(SID), { kind: 'clip' })).status).toBe(201);
  });
});

it('refuses bad input before any service runs', async () => {
  const bad: [string, object][] = [
    [ADMIN[2][1], { kind: 'party' }], [ADMIN[2][1], { kind: 'clip', note: 'x'.repeat(501) }], [ADMIN[2][1], { kind: 'clip', extra: 1 }],
    [ADMIN[3][1], {}], [ADMIN[3][1], { text: '   ' }], [ADMIN[4][1], { choice: 3 }], [ADMIN[4][1], {}],
  ];
  for (const [p, body] of bad) expect([p, body, (await go('post', p, body)).status]).toEqual([p, body, 400]);
  expect((await go('get', '/api/admin/live/sessions/nope/status')).status).toBe(404);
  expect((await go('post', `/api/admin/live/sessions/${SID}/questions/nope/answer`, { text: 'x' })).status).toBe(404);
  expect(markMoment).not.toHaveBeenCalled(); expect(answerPrivateQuestion).not.toHaveBeenCalled();
});

it('answers pass the service status through: 409 when already answered', async () => {
  (answerPrivateQuestion as jest.Mock).mockRejectedValueOnce(new QuestionError(409, 'Already answered', 'already_answered'));
  expect((await go('post', ADMIN[3][1], { text: 'Yes' })).status).toBe(409);
  (answerChatEscalation as jest.Mock).mockRejectedValueOnce(new GuestError(409, 'Already answered'));
  expect((await go('post', ADMIN[4][1], { choice: 0 })).status).toBe(409);
  expect(answerPrivateQuestion).toHaveBeenCalledWith(SID, QID, { text: 'Yes', by: 'a@example.com' });
});

it('a malformed answer fails loud outside production, for the status and for both answers', async () => {
  (getLiveStatus as jest.Mock).mockResolvedValueOnce({ ...STATUS, state: 'vibes' });
  expect((await go('get', ADMIN[0][1])).status).toBe(500);
  (answerPrivateQuestion as jest.Mock).mockResolvedValueOnce({ posted: 'yes' });
  expect((await go('post', ADMIN[3][1], { text: 'Yes' })).status).toBe(500);
  (answerChatEscalation as jest.Mock).mockResolvedValueOnce({ posted: true, who: 'Maria' });
  expect((await go('post', ADMIN[4][1], { choice: 0 })).status).toBe(500);
  expect((await go('post', ADMIN[4][1], { choice: 0 })).body).toEqual({ posted: true });
});
