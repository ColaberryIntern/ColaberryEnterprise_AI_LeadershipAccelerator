import express from 'express';
import request from 'supertest';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import { draftPack, fakeBridge, world, type World } from '../../services/solutionPacks/__tests__/memoryPackWorld';
import { callWorld, CONFIG_ON, type CallWorld } from '../../services/solutionPacks/packCall/__tests__/packCallWorld';
import { createAliPublicRouter } from '../aliPublicRoutes';
import { createConnectAdminRouter } from '../admin/connectRoutes';
import { SOLUTIONS_API_BASE } from '../solutionPackPublicRoutes';
import { CALL_MESSAGES } from '../solutionPackCallRoutes';

/**
 * SP1.10 "Call me now" through the real public routers (mountSynapseConnect, the pack visibility rule) with in-memory
 * stores and a fake Verify / gateway. No network, no database, no call.
 */
const PACK = `${SOLUTIONS_API_BASE}/insurance`;
const PHONE = '214 555 0123';

let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const consoleText = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).join('\n');

function appWith(w: World, on = true): { app: express.Express; cw: CallWorld } {
  const cw = callWorld({ findDemo: (id) => w.knowledge.findDemo(id) }, on ? CONFIG_ON : { ...CONFIG_ON, enabled: false });
  const solutionPacks = {
    packs: { store: w.packs }, demo: w.demo, samplePhone: null, calls: cw.d,
    share: { sessions: w.sessions, sourceById: (id: string) => w.sources.findById(id), store: w.store, bridge: fakeBridge() },
  };
  const admin = createConnectAdminRouter({ store: w.sources, now: () => new Date('2027-01-11T16:00:00Z'), code: () => 'cod222' },
    undefined, undefined, undefined, undefined, undefined, { packs: { store: w.packs }, knowledge: w.knowledge });
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ sessions: w.sessions, solutionPacks }), adminRouter: admin }, true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, cw };
}

const form = (w: World) => ({ agency: 'Sample Agency', agent_first_name: 'Sam', website: 'https://agency.example.com', city: 'Sampletown', lines: ['auto'], persona: w.packs.rows[0].personas[0].key });
async function session(app: express.Express): Promise<string> { return (await request(app).get(PACK)).body.session_id as string; }
async function startedSession(w: World, app: express.Express): Promise<string> {
  const id = await session(app);
  expect((await request(app).post(`${PACK}/session/${id}/start`).send(form(w))).status).toBe(200);
  return id;
}

describe('call_available on the pack page', () => {
  it('false when the feature is off, true when on', async () => {
    const w = world();
    expect((await request(appWith(w, false).app).get(PACK)).body.pack.call_available).toBe(false);
    expect((await request(appWith(w, true).app).get(PACK)).body.pack.call_available).toBe(true);
  });
});

describe('Call me now over HTTP', () => {
  it('off: both endpoints are 404 NotAvailable', async () => {
    const w = world();
    const { app } = appWith(w, false);
    const id = await startedSession(w, app);
    const a = await request(app).post(`${PACK}/session/${id}/call/code`).send({ phone: PHONE, consent: true });
    expect([a.status, a.body.error_class]).toEqual([404, 'NotAvailable']);
    expect((await request(app).post(`${PACK}/session/${id}/call`).send({ code: '123456' })).status).toBe(404);
  });

  it('code, then call: 202 twice; the number never reaches a log line or a response', async () => {
    const w = world();
    const { app, cw } = appWith(w);
    const id = await startedSession(w, app);
    const a = await request(app).post(`${PACK}/session/${id}/call/code`).send({ phone: PHONE, consent: true });
    expect(a.status).toBe(202);
    expect(a.body).toEqual({ status: 'code_sent', expires_in_minutes: 10 });
    const b = await request(app).post(`${PACK}/session/${id}/call`).send({ code: '123456' });
    expect(b.status).toBe(202);
    expect(b.body).toEqual({ status: 'calling', outcome: 'accepted' });
    expect(cw.d.dispatch).toHaveBeenCalledTimes(1);
    const twice = await request(app).post(`${PACK}/session/${id}/call`).send({ code: '123456' });
    expect([twice.status, twice.body.error_class, twice.body.error]).toEqual([409, 'CallInProgress', CALL_MESSAGES.CallInProgress]);
    for (const t of [consoleText(), JSON.stringify(cw.logs)]) expect(t).not.toMatch(/2145550123|555 0123/);
  });

  it('refusals carry a visitor sentence and a stable error_class', async () => {
    const w = world();
    const { app } = appWith(w);
    const fresh = await session(app);
    const notStarted = await request(app).post(`${PACK}/session/${fresh}/call/code`).send({ phone: PHONE, consent: true });
    expect([notStarted.status, notStarted.body]).toEqual([409, { error: CALL_MESSAGES.DemoNotStarted, error_class: 'DemoNotStarted' }]);
    const id = await startedSession(w, app);
    const noConsent = await request(app).post(`${PACK}/session/${id}/call/code`).send({ phone: PHONE, consent: false });
    expect([noConsent.status, noConsent.body.error_class]).toEqual([400, 'ConsentRequired']);
    const badPhone = await request(app).post(`${PACK}/session/${id}/call/code`).send({ phone: '+44 20 7946 0958', consent: true });
    expect([badPhone.status, badPhone.body.error_class]).toEqual([400, 'ValidationError']);
    const extra = await request(app).post(`${PACK}/session/${id}/call/code`).send({ phone: PHONE, consent: true, name: 'x' });
    expect(extra.status).toBe(400);
    const noCode = await request(app).post(`${PACK}/session/${id}/call`).send({ code: '123456' });
    expect([noCode.status, noCode.body.error_class]).toEqual([409, 'NotVerified']);
    await request(app).post(`${PACK}/session/${id}/call/code`).send({ phone: PHONE, consent: true });
    const wrong = await request(app).post(`${PACK}/session/${id}/call`).send({ code: '000000' });
    expect([wrong.status, wrong.body.error_class, wrong.body.attempts_left]).toEqual([400, 'WrongCode', 4]);
    expect((await request(app).post(`${PACK}/session/not-a-uuid/call`).send({ code: '123456' })).status).toBe(400);
  });

  it('a draft pack refuses the call routes to the public (404)', async () => {
    const w = world([draftPack()]);
    const { app } = appWith(w);
    const s = await w.sessionRows.insert({ field_lead_source_id: w.sources.rows[0].id, correlation_id: 'c' });
    expect((await request(app).post(`${PACK}/session/${s.id}/call/code`).send({ phone: PHONE, consent: true })).status).toBe(404);
  });
});
