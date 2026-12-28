import express from 'express';
import request from 'supertest';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import { MODEL_CALLS_PER_SESSION, type AnswerDeps, type AnswerStore } from '../../services/synapseConnect/connectAnswerService';
import { analyzeAnswer, TIMEOUT_MS, type AnalyzerDeps } from '../../services/synapseConnect/expressAnalyzer';
import { ALI_PUBLIC_BASE, createAliPublicRouter } from '../aliPublicRoutes';

/**
 * SC3.6 (NF-6): every structured log line the SC3 group writes for one request carries that request's correlation id,
 * from the route through connectAnswerService into the real analyzer (only the model call and the spend reader are
 * fakes). Covers the answered, analyzer, fallback and daily-cap events, and select's selected / refused events.
 */
const SID = '5e550000-0000-4000-8000-000000000001';
const CID = 'sc36-corr-0000-4000-8000-abcdef012345';
const ANSWER = "We're a construction company in Plano with about 40 people. Our estimates take forever.";
const GOOD = JSON.stringify({ industry_id: 'construction', size: '40 people', place: 'Plano', problems: [{ opportunity_key: 'construction.faster_estimates', quote: 'Our estimates take forever' }], custom_problem: null });

let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const lines = (): Array<{ event: string; correlation_id: string; service: string }> =>
  spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

function store(): AnswerStore {
  const row = { id: SID, answer_text: null as string | null, profile: null as unknown, opportunities: null as unknown, model_calls: 0 };
  return {
    async find(id) { return id === SID ? { ...row } : null; },
    async saveAnswer(_id, v) { Object.assign(row, v); },
    async saveSelection() { /* not read back here */ },
    async claimModelCall() { if (row.model_calls >= MODEL_CALLS_PER_SESSION) return false; row.model_calls += 1; return true; },
  };
}

function appWith(analyzer: Partial<AnalyzerDeps>) {
  const deps: AnalyzerDeps = { complete: async () => GOOD, spentToday: async () => 0, capUsd: 10, model: 'gpt-4o-mini', timeoutMs: TIMEOUT_MS, ...analyzer };
  const answers: AnswerDeps = { store: store(), analyze: (a, c) => analyzeAnswer(a, c, deps) };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ answers }) }, true);
  return app;
}

const connectLines = () => lines().filter((l) => l.service === 'synapse-connect');

describe('SC3 log lines carry the request correlation id (NF-6)', () => {
  it.each([
    ['the model answers', {}, ['synapse_connect_answer_analyzed', 'synapse_connect_session_answered']],
    ['the model fails (fallback)', { complete: async () => 'not json' }, ['synapse_connect_analyzer_fallback', 'synapse_connect_answer_analyzed', 'synapse_connect_session_answered']],
    ['the daily cap is reached', { spentToday: async () => 10 }, ['synapse_connect_daily_cap_reached', 'synapse_connect_answer_analyzed', 'synapse_connect_session_answered']],
  ])('answer when %s', async (_name, analyzer, events) => {
    const res = await request(appWith(analyzer)).post(`${ALI_PUBLIC_BASE}/session/${SID}/answer`).set('X-Correlation-ID', CID).send({ answer: ANSWER });
    expect(res.status).toBe(200);
    expect(res.headers['x-correlation-id']).toBe(CID);
    const got = connectLines();
    // Lines are gathered per console method (log, warn, error), so compare as sets, not in emission order.
    expect(got.map((l) => l.event).sort()).toEqual([...events].sort());
    for (const l of got) expect(l.correlation_id).toBe(CID);
  });

  it('select, selected and refused, with the same id', async () => {
    const app = appWith({});
    const refused = await request(app).post(`${ALI_PUBLIC_BASE}/session/${SID}/select`).set('X-Correlation-ID', CID).send({ key: 'construction.faster_estimates' });
    expect(refused.status).toBe(409);
    await request(app).post(`${ALI_PUBLIC_BASE}/session/${SID}/answer`).set('X-Correlation-ID', CID).send({ answer: ANSWER });
    const picked = await request(app).post(`${ALI_PUBLIC_BASE}/session/${SID}/select`).set('X-Correlation-ID', CID).send({ key: 'construction.faster_estimates' });
    expect(picked.status).toBe(200);
    const events = connectLines().map((l) => l.event);
    expect(events).toEqual(expect.arrayContaining(['synapse_connect_select_refused', 'synapse_connect_opportunity_selected']));
    for (const l of connectLines()) expect(l.correlation_id).toBe(CID);
  });

  it('a request without the header still gets one id, shared by all its lines', async () => {
    await request(appWith({})).post(`${ALI_PUBLIC_BASE}/session/${SID}/answer`).send({ answer: ANSWER });
    const ids = new Set(connectLines().map((l) => l.correlation_id));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toMatch(/^[0-9a-f-]{36}$/);
  });
});
