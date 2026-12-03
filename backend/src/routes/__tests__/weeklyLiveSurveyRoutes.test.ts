jest.mock('../../services/sessionLiveStateService', () => ({ ...jest.requireActual('../../services/sessionLiveStateService'), getBroadcast: jest.fn() }));
jest.mock('../../services/sessionGuestStore', () => ({ ...jest.requireActual('../../services/sessionGuestStore'), findGuest: jest.fn(), countGuests: jest.fn() }));
jest.mock('../../services/weeklyLive/survey/surveyStore', () => ({ upsertAnswer: jest.fn(), listAnswers: jest.fn(), getSurvey: jest.fn(), markOpened: jest.fn(), myAnswer: jest.fn() }));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { mintKitToken } from '../../services/classKit/kitToken';
import { mintGuestPass } from '../../services/sessionGuestService';
import { getBroadcast } from '../../services/sessionLiveStateService';
import { countGuests, findGuest } from '../../services/sessionGuestStore';
import * as store from '../../services/weeklyLive/survey/surveyStore';
import router from '../weeklyLiveSurveyRoutes';

/** WL5.6 class survey: the guest answer (guest pass, public) and the deck's word chart (kit token or full admin). */
const SID = '5b8a95b7-1a88-42d5-b257-fd786d071f6e'; const OTHER = '7b8a95b7-1a88-42d5-b257-fd786d071f6e'; const GID = '9c8a95b7-1a88-42d5-b257-fd786d071f6e';
const app = express(); app.use(express.json()); app.use(router);
const ANSWER = `/api/portal/sessions/${SID}/guest-answer`;
const RESULTS = (t?: string, sid = SID) => `/api/portal/sessions/${sid}/survey/eats-your-week${t ? `?t=${encodeURIComponent(t)}` : ''}`;
const pass = mintGuestPass(SID, GID);
const survey = (state = 'voting') => ({ phase: 'question', question: { key: 'eats-your-week', kind: 'survey', q: 'What eats your week?', options: [], revealed: false, theater: { state } } });
const answer = (body: object, p: string | null = pass) => { const r = request(app).post(ANSWER); return (p ? r.set('X-Guest-Pass', p) : r).send(body); };
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const t0 = new Date(Date.now() - 120_000);

beforeEach(() => {
  jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => undefined);
  (findGuest as jest.Mock).mockResolvedValue({ id: GID, session_id: SID, name: 'Pat Doe', email: 'pat@example.com' });
  (getBroadcast as jest.Mock).mockResolvedValue(survey());
  (countGuests as jest.Mock).mockResolvedValue(4);
  (store.getSurvey as jest.Mock).mockResolvedValue({ question: 'What eats your week?', ask: '', opened_at: t0 });
  (store.listAnswers as jest.Mock).mockResolvedValue([
    { norm: 'email', first_at: t0, updated_at: t0, changes: 0 }, { norm: 'email', first_at: t0, updated_at: t0, changes: 1 }, { norm: 'reports', first_at: t0, updated_at: t0, changes: 0 },
  ]);
});

describe('POST guest-answer', () => {
  it('stores a 5-word answer for this guest and echoes it', async () => {
    const r = await answer({ poll_key: 'eats-your-week', text: '  Weekly  status reports ' });
    expect([r.status, r.body]).toEqual([200, { ok: true, text: 'Weekly status reports' }]);
    expect(store.upsertAnswer).toHaveBeenCalledWith(SID, 'eats-your-week', GID, 'Weekly status reports', 'weekly status reports');
  });
  it('refuses 6 words with the plain message and stores nothing', async () => {
    const r = await answer({ poll_key: 'eats-your-week', text: 'one two three four five six' });
    expect([r.status, r.body.error]).toEqual([400, 'Keep it to 5 words or less.']);
    expect(store.upsertAnswer).not.toHaveBeenCalled();
  });
  it('401 without a pass, with a forged pass, or with another session\'s pass', async () => {
    expect((await answer({ poll_key: 'eats-your-week', text: 'x' }, null)).status).toBe(401);
    expect((await answer({ poll_key: 'eats-your-week', text: 'x' }, 'forged')).status).toBe(401);
    expect((await answer({ poll_key: 'eats-your-week', text: 'x' }, mintGuestPass(OTHER, GID))).status).toBe(401);
    expect(store.upsertAnswer).not.toHaveBeenCalled();
  });
  it('409 when that survey is not on screen, is a poll, or answers are closed', async () => {
    expect((await answer({ poll_key: 'something-else', text: 'x' })).status).toBe(409);
    (getBroadcast as jest.Mock).mockResolvedValueOnce({ phase: 'question', question: { ...survey().question, kind: 'poll', options: ['a', 'b'] } });
    expect((await answer({ poll_key: 'eats-your-week', text: 'x' })).status).toBe(409);
    (getBroadcast as jest.Mock).mockResolvedValueOnce(survey('locked'));
    expect((await answer({ poll_key: 'eats-your-week', text: 'x' })).body.error).toBe('Answers are closed for this question');
    (getBroadcast as jest.Mock).mockResolvedValueOnce({ phase: 'status', question: null });
    expect((await answer({ poll_key: 'eats-your-week', text: 'x' })).status).toBe(409);
    expect(store.upsertAnswer).not.toHaveBeenCalled();
  });
  it('400 on a malformed body, 404 on a bad session id', async () => {
    expect((await answer({ poll_key: 'BAD KEY', text: 'x' })).status).toBe(400);
    expect((await answer({ poll_key: 'eats-your-week', text: 'x', extra: 1 })).status).toBe(400);
    expect((await answer({ poll_key: 'eats-your-week' })).status).toBe(400);
    expect((await request(app).post('/api/portal/sessions/nope/guest-answer').set('X-Guest-Pass', pass).send({ poll_key: 'eats-your-week', text: 'x' })).status).toBe(404);
  });
});

describe('GET survey results', () => {
  it('this session\'s kit token gets words, KPIs and a prompt from those words only, with no names or ids', async () => {
    const r = await request(app).get(RESULTS(mintKitToken(SID)));
    expect(r.status).toBe(200);
    expect(r.body.words).toEqual([{ text: 'email', count: 2, order: 0 }, { text: 'reports', count: 1, order: 1 }]);
    expect(r.body.kpis).toMatchObject({ answered: 3, checkedIn: 4, responseRate: 75, distinct: 2, changed: 1 });
    expect(r.body.prompt).toContain('- email (2)\n- reports (1)');
    const raw = JSON.stringify(r.body);
    expect(raw).not.toMatch(/Pat|pat@example|guest|9c8a95b7/);
  });
  it('a missing, forged or other-session token is 401; a scoped staff login 403; a full admin 200', async () => {
    expect((await request(app).get(RESULTS())).status).toBe(401);
    expect((await request(app).get(RESULTS('not-a-token'))).status).toBe(401);
    expect((await request(app).get(RESULTS(mintKitToken(OTHER)))).status).toBe(401);
    const scoped = MGMT_ROLES.find((r) => r !== 'owner' && r !== 'admin');
    expect((await request(app).get(RESULTS()).set('Authorization', bearer({ mgmt_role: scoped }))).status).toBe(403);
    expect((await request(app).get(RESULTS()).set('Authorization', bearer())).status).toBe(200);
  });
  it('a bad key is 404; a survey with no answers yet is empty, never an error', async () => {
    expect((await request(app).get(`/api/portal/sessions/${SID}/survey/BAD%20KEY`).set('Authorization', bearer())).status).toBe(404);
    (store.listAnswers as jest.Mock).mockResolvedValueOnce([]); (store.getSurvey as jest.Mock).mockResolvedValueOnce(null);
    const r = await request(app).get(RESULTS()).set('Authorization', bearer());
    expect([r.status, r.body.words, r.body.prompt, r.body.kpis.answered]).toEqual([200, [], '', 0]);
  });
});
