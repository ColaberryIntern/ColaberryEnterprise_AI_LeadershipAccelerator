import express from 'express';
import request from 'supertest';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import { answerSession, MODEL_CALLS_PER_SESSION, selectOpportunity, type AnswerDeps, type AnswerState, type AnswerStore } from '../../services/synapseConnect/connectAnswerService';
import { matchAnswer } from '../../services/synapseConnect/expressMatcher';
import type { AnalysisOutcome } from '../../services/synapseConnect/expressAnalyzer';
import { ALI_PUBLIC_BASE, createAliPublicRouter } from '../aliPublicRoutes';
import { ANSWERS_PER_SESSION_MINUTE, SESSION_ROUTES_PER_IP_MINUTE } from '../aliSessionRoutes';

/**
 * SC3.5: POST /api/ali/session/:id/answer and /select through the real router, mountSynapseConnect, limiters and
 * connectAnswerService, with an in-memory session store and a fake analyzer (the Postgres store is covered by
 * services/synapseConnect/__tests__/connectAnswerStore.integration.test.ts, which runs in CI).
 */
const SID = '5e550000-0000-4000-8000-000000000001';
const SID2 = '5e550000-0000-4000-8000-000000000002';
const ANSWER = "We're a construction company in Plano with about 40 people. Our estimates take forever and we lose track of follow-ups after bids.";

let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const lines = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

function memoryAnswerStore(ids: string[]): AnswerStore & { rows: Map<string, AnswerState & Record<string, unknown>> } {
  const rows = new Map<string, AnswerState & Record<string, unknown>>();
  for (const id of ids) rows.set(id, { id, answer_text: null, profile: null, opportunities: null, model_calls: 0 });
  return {
    rows,
    async find(id) { const r = rows.get(id); return r ? { id: r.id, answer_text: r.answer_text, profile: r.profile, opportunities: r.opportunities, model_calls: r.model_calls } : null; },
    async saveAnswer(id, v) { Object.assign(rows.get(id)!, v); },
    async saveSelection(id, v) { Object.assign(rows.get(id)!, v); },
    async claimModelCall(id) {
      const r = rows.get(id)!;
      if (r.model_calls >= MODEL_CALLS_PER_SESSION) return false;
      r.model_calls += 1;
      return true;
    },
  };
}

function appWith(opts: { enabled?: boolean; failStore?: boolean } = {}) {
  const store = memoryAnswerStore([SID, SID2]);
  if (opts.failStore) store.find = async () => { throw Object.assign(new Error('connection reset'), { name: 'SequelizeConnectionError' }); };
  const analyze = jest.fn(async (answer: string): Promise<AnalysisOutcome> => ({ result: matchAnswer(answer), analyzer: 'model', reason: null }));
  const answers: AnswerDeps = { store, analyze };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ answers }) }, opts.enabled ?? true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, store, analyze };
}

const answerUrl = (id: string) => `${ALI_PUBLIC_BASE}/session/${id}/answer`;
const selectUrl = (id: string) => `${ALI_PUBLIC_BASE}/session/${id}/select`;

describe('POST /api/ali/session/:id/answer', () => {
  it('returns the profile and exactly three tagged opportunities, raised ones first', async () => {
    const { app, analyze } = appWith();
    const res = await request(app).post(answerUrl(SID)).send({ answer: ANSWER });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.profile).toEqual({ industry_id: 'construction', industry_name: 'Construction', size: '40 people', place: 'Plano' });
    expect(res.body.opportunities.map((o: { key: string }) => o.key)).toEqual(['construction.faster_estimates', 'construction.consistent_follow_up', 'construction.change_order_capture']);
    expect(res.body.opportunities.map((o: { tag_label: string }) => o.tag_label)).toEqual(['You mentioned this', 'You mentioned this', 'Common in your industry']);
    expect(res.body.opportunities[0].range).toEqual({ low: 27000, high: 53000 });
    expect(analyze).toHaveBeenCalledTimes(1);
    const ev = lines().find((l) => l.event === 'synapse_connect_session_answered');
    expect(ev.context).toMatchObject({ session_id: SID, replay: false, analyzer: 'model', session_capped: false });
    expect(ev.correlation_id).toEqual(expect.any(String));
  });

  it('answer twice returns the same opportunities without a second analysis (also with extra spaces)', async () => {
    const { app, analyze } = appWith();
    const a = await request(app).post(answerUrl(SID)).send({ answer: ANSWER });
    const b = await request(app).post(answerUrl(SID)).send({ answer: `  ${ANSWER}  ` });
    expect(b.status).toBe(200);
    expect(b.body).toEqual(a.body);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(lines().filter((l) => l.event === 'synapse_connect_session_answered').map((l) => l.context.replay)).toEqual([false, true]);
  });

  it('a new answer is analyzed again, up to 3 model calls a session, then the matcher answers', async () => {
    const { app, analyze, store } = appWith();
    for (let i = 0; i < 5; i += 1) {
      const res = await request(app).post(answerUrl(SID)).send({ answer: `${ANSWER} Version ${i}.` });
      expect(res.status).toBe(200);
    }
    expect(analyze).toHaveBeenCalledTimes(MODEL_CALLS_PER_SESSION);
    expect(store.rows.get(SID)!.model_calls).toBe(3);
    const capped = lines().filter((l) => l.event === 'synapse_connect_session_answered').map((l) => l.context.session_capped);
    expect(capped).toEqual([false, false, false, true, true]);
    expect(store.rows.get(SID)!.analyzer).toBe('matcher');
  });

  it('stores choices only: no identity, IP or headers on the session', async () => {
    const { app, store } = appWith();
    await request(app).post(answerUrl(SID)).set('X-Forwarded-For', '203.0.113.9').send({ answer: ANSWER });
    expect(Object.keys(store.rows.get(SID)!).sort()).toEqual(['analyzer', 'answer_text', 'id', 'model_calls', 'opportunities', 'profile']);
  });

  it.each([
    ['an unknown session', '5e550000-0000-4000-8000-0000000000ff'],
    ['a malformed session id', 'not-a-session'],
  ])('404 for %s', async (_name, id) => {
    const { app, analyze } = appWith();
    const res = await request(app).post(answerUrl(id)).send({ answer: ANSWER });
    expect(res.status).toBe(404);
    expect(analyze).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty answer', { answer: '   ' }],
    ['an answer over 2,000 characters', { answer: 'a'.repeat(2001) }],
    ['a missing answer', {}],
    ['an extra field', { answer: ANSWER, email: 'x@example.com' }],
    ['a non-string answer', { answer: 42 }],
  ])('400 for %s, naming fields not values', async (_name, body) => {
    const { app } = appWith();
    const res = await request(app).post(answerUrl(SID)).send(body);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('x@example.com');
  });

  it('accepts exactly 2,000 characters', async () => {
    const { app } = appWith();
    expect((await request(app).post(answerUrl(SID)).send({ answer: 'b'.repeat(2000) })).status).toBe(200);
  });

  it('500 with a plain message and the error class logged when the store fails', async () => {
    const { app } = appWith({ failStore: true });
    const res = await request(app).post(answerUrl(SID)).send({ answer: ANSWER });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'That did not go through. Try again.' });
    const failed = lines().find((l) => l.event === 'synapse_connect_answer_failed');
    expect(failed.error_class).toBe('SequelizeConnectionError');
    expect(JSON.stringify(failed)).not.toContain('connection reset');
  });

  it('does not exist with the flag off', async () => {
    const { app } = appWith({ enabled: false });
    expect((await request(app).post(answerUrl(SID)).send({ answer: ANSWER })).status).toBe(404);
    expect((await request(app).post(selectUrl(SID)).send({ key: 'construction.faster_estimates' })).status).toBe(404);
  });
});

describe('POST /api/ali/session/:id/select', () => {
  it('409 before an answer, logged as a refusal with the correlation id', async () => {
    const { app } = appWith();
    expect((await request(app).post(selectUrl(SID)).send({ key: 'construction.faster_estimates' })).status).toBe(409);
    const refused = lines().find((l) => l.event === 'synapse_connect_select_refused');
    expect(refused).toMatchObject({ error_class: 'ValidationError', context: { reason: 'no_answer' } });
    expect(refused.correlation_id).toEqual(expect.any(String));
  });

  it('starting numbers give the kit check case: 1,404 hours and $42,120', async () => {
    const { app, store } = appWith();
    await request(app).post(answerUrl(SID)).send({ answer: ANSWER });
    const res = await request(app).post(selectUrl(SID)).send({ key: 'construction.faster_estimates' });
    expect(res.status).toBe(200);
    expect(res.body.selected.inputs).toEqual({ perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 });
    expect(Math.round(res.body.selected.figures.hours)).toBe(1404);
    expect(Math.round(res.body.selected.figures.recovered)).toBe(42120);
    expect(res.body.selected.human_gates).toEqual(['Approve the pricing', 'Approve the send']);
    expect(store.rows.get(SID)).toMatchObject({ selected_key: 'construction.faster_estimates' });
  });

  it('the visitor\'s own four inputs drive the figures, and the same select twice is the same', async () => {
    const { app } = appWith();
    await request(app).post(answerUrl(SID)).send({ answer: ANSWER });
    const inputs = { perWeek: 400, minutesEach: 240, hourlyRate: 150, recovery: 0.8 };
    const a = await request(app).post(selectUrl(SID)).send({ key: 'construction.faster_estimates', inputs });
    const b = await request(app).post(selectUrl(SID)).send({ key: 'construction.faster_estimates', inputs });
    expect(a.body.selected.figures.recovered).toBe(9984000);
    expect(b.body).toEqual(a.body);
  });

  it.each([
    ['volume over 400', { perWeek: 401, minutesEach: 45, hourlyRate: 30, recovery: 0.6 }],
    ['recovery off the 5 percent step', { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.62 }],
    ['a missing input', { perWeek: 60, minutesEach: 45, hourlyRate: 30 }],
  ])('400 for %s', async (_name, inputs) => {
    const { app } = appWith();
    await request(app).post(answerUrl(SID)).send({ answer: ANSWER });
    const res = await request(app).post(selectUrl(SID)).send({ key: 'construction.faster_estimates', inputs });
    expect(res.status).toBe(400);
    expect(res.body.fields).toEqual(['inputs']);
  });

  it.each([
    ['a library key from another industry', 'healthcare.scheduling'],
    ['a made-up key', 'construction.mind_control'],
    ['"custom" (a custom problem has no library numbers)', 'custom'],
  ])('422 for %s', async (_name, key) => {
    const { app } = appWith();
    await request(app).post(answerUrl(SID)).send({ answer: ANSWER });
    expect((await request(app).post(selectUrl(SID)).send({ key })).status).toBe(422);
  });

  it('404 for an unknown session', async () => {
    const { app } = appWith();
    expect((await request(app).post(selectUrl('5e550000-0000-4000-8000-0000000000ff')).send({ key: 'construction.faster_estimates' })).status).toBe(404);
  });
});

describe('connectAnswerService called directly (defenses the router hides)', () => {
  it('trims the answer itself, so a direct caller replays too', async () => {
    const store = memoryAnswerStore([SID]);
    const analyze = jest.fn(async (answer: string): Promise<AnalysisOutcome> => ({ result: matchAnswer(answer), analyzer: 'model', reason: null }));
    await answerSession(SID, ANSWER, 'c1', { store, analyze });
    const again = await answerSession(SID, `\n  ${ANSWER}\t `, 'c2', { store, analyze });
    expect(again).toMatchObject({ status: 'ok', replay: true });
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it('never sends a malformed id to the store (Postgres would throw on a non-UUID and turn a 404 into a 500)', async () => {
    const store = memoryAnswerStore([SID]);
    store.find = jest.fn(async (id: string) => { if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('invalid input syntax for type uuid'); return null; });
    const analyze = jest.fn();
    expect(await answerSession('not-a-session', ANSWER, 'c3', { store, analyze })).toEqual({ status: 'no_session' });
    expect(await selectOpportunity("1' OR '1'='1", { key: 'construction.faster_estimates' }, { store, analyze })).toEqual({ status: 'no_session' });
    expect(store.find).not.toHaveBeenCalled();
  });
});

describe('limits', () => {
  it(`429 after ${ANSWERS_PER_SESSION_MINUTE} answers a minute on one session; another session is unaffected`, async () => {
    const { app } = appWith();
    for (let i = 0; i < ANSWERS_PER_SESSION_MINUTE; i += 1) {
      expect((await request(app).post(answerUrl(SID)).send({ answer: ANSWER })).status).toBe(200);
    }
    const blocked = await request(app).post(answerUrl(SID)).send({ answer: ANSWER });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: 'Too many requests. Try again in a minute.' });
    expect((await request(app).post(answerUrl(SID2)).send({ answer: ANSWER })).status).toBe(200);
  });

  it(`429 once one IP passes ${SESSION_ROUTES_PER_IP_MINUTE} a minute across answer and select and many sessions`, async () => {
    const { app } = appWith();
    const ids = Array.from({ length: 8 }, (_, i) => `5e550000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`);
    let sent = 0;
    for (const id of ids) {
      for (let i = 0; i < 8 && sent < SESSION_ROUTES_PER_IP_MINUTE; i += 1) {
        const path = i % 2 ? selectUrl(id) : answerUrl(id);
        const res = await request(app).post(path).send(i % 2 ? { key: 'construction.faster_estimates' } : { answer: ANSWER });
        expect(res.status).not.toBe(429);
        sent += 1;
      }
    }
    expect(sent).toBe(SESSION_ROUTES_PER_IP_MINUTE);
    expect((await request(app).post(answerUrl(SID)).send({ answer: ANSWER })).status).toBe(429);
  });
});
