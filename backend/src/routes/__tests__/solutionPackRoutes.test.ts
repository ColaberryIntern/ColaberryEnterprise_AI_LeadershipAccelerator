import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import { applyMint, planMint } from '../../services/solutionPacks/packSourceMinting';
import { MAX_MESSAGE_CHARS } from '../../services/solutionPacks/packDemoPrompt';
import { draftPack, fakeBridge, livePack, readFixture, reply, world, type World } from '../../services/solutionPacks/__tests__/memoryPackWorld';
import { ALI_PUBLIC_BASE, createAliPublicRouter } from '../aliPublicRoutes';
import { createConnectAdminRouter } from '../admin/connectRoutes';
import { PACKS_ADMIN_BASE } from '../admin/connectSolutionPackRoutes';
import { SOLUTIONS_API_BASE } from '../solutionPackPublicRoutes';

/**
 * SP1.1 to SP1.4 through the real routers (mountSynapseConnect, the real guards) with in-memory stores: the draft
 * gate, the demo's caps as HTTP answers, the card's redirect for a pack code, and the admin API.
 */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN = `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin' }, env.jwtSecret)}`;
const PACK = `${SOLUTIONS_API_BASE}/insurance`;

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => spies.forEach((s) => s.mockRestore()));
const logs = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

function appWith(w: World, enabled = true) {
  const solutionPacks = {
    packs: { store: w.packs }, demo: w.demo, samplePhone: null,
    share: { sessions: w.sessions, sourceById: (id: string) => w.sources.findById(id), store: w.store, bridge: fakeBridge() },
  };
  const admin = createConnectAdminRouter({ store: w.sources, now: () => new Date('2027-01-11T16:00:00Z'), code: () => 'cod222' },
    undefined, undefined, undefined, undefined, undefined, { packs: { store: w.packs }, knowledge: w.knowledge });
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ sessions: w.sessions, solutionPacks }), adminRouter: admin }, enabled);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return app;
}

const form = (w: World) => ({ agency: 'Sample Agency', agent_first_name: 'Sam', website: 'https://agency.example.com', city: 'Sampletown', lines: ['auto'], persona: w.packs.rows[0].personas[0].key });

async function startedSession(w: World, app: express.Express): Promise<string> {
  const res = await request(app).get(PACK);
  const id = res.body.session_id as string;
  expect((await request(app).post(`${PACK}/session/${id}/start`).send(form(w))).status).toBe(200);
  return id;
}

describe('public pack page', () => {
  it('a draft is 404 and noindex to the public, and a preview (200, noindex, internal) to an admin', async () => {
    const w = world([draftPack()]);
    const app = appWith(w);
    const out = await request(app).get(PACK);
    expect(out.status).toBe(404);
    expect(out.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(w.sessionRows.rows).toHaveLength(0);
    const preview = await request(app).get(PACK).set('Authorization', ADMIN);
    expect(preview.status).toBe(200);
    expect(preview.body.preview).toBe(true);
    expect(preview.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(w.sessionRows.rows[0].is_internal).toBe(true);
  });

  it('a live pack is served without the prompt, the rules or the never lists', async () => {
    const w = world();
    const res = await request(appWith(w)).get(PACK);
    expect(res.status).toBe(200);
    expect(res.headers['x-robots-tag']).toBeUndefined();
    expect(res.body.preview).toBe(false);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain(w.packs.rows[0].prompt.template.slice(0, 30));
    for (const s of w.packs.rows[0].never_say) expect(body).not.toContain(s);
    expect(res.body.pack.sample_phone).toBeNull();
  });

  it('unknown slug 404; flag off 404', async () => {
    const w = world();
    expect((await request(appWith(w)).get(`${SOLUTIONS_API_BASE}/dental`)).status).toBe(404);
    expect((await request(appWith(w, false)).get(PACK)).status).toBe(404);
  });
});

describe('demo over HTTP', () => {
  it('start, one message, then the summary and a share', async () => {
    const w = world();
    const app = appWith(w);
    const id = await startedSession(w, app);
    w.model.next.push(reply('Happy to help. What is your name?'));
    const msg = await request(app).post(`${PACK}/session/${id}/message`).send({ history: [], message: 'quote please' });
    expect(msg.status).toBe(200);
    expect(msg.body).toMatchObject({ reply: 'Happy to help. What is your name?', turn: 1, ended: false });
    w.model.next.push(JSON.stringify({ line: 'auto', fields: { name: 'Pat Example' }, callback: null, notes: null, urgent: false }));
    const sum = await request(app).post(`${PACK}/session/${id}/summary`).send({ history: [{ role: 'visitor', text: 'quote please' }] });
    expect(sum.status).toBe(200);
    expect(sum.body.summary.complete).toBe(false);
    const share = await request(app).post(`${PACK}/session/${id}/share`).send({ name: 'Pat', email: 'pat@example.com', consent: true });
    const twice = await request(app).post(`${PACK}/session/${id}/share`).send({ name: 'Pat', email: 'pat@example.com', consent: true });
    expect([share.status, twice.status]).toEqual([200, 200]);
    expect(w.store.leads.size).toBe(1);
  });

  it('a message over the length cap is 400 with no model call; a phone on share is 400', async () => {
    const w = world();
    const app = appWith(w);
    const id = await startedSession(w, app);
    const res = await request(app).post(`${PACK}/session/${id}/message`).send({ history: [], message: 'x'.repeat(MAX_MESSAGE_CHARS + 1) });
    expect(res.status).toBe(400);
    expect(w.model.calls).toHaveLength(0);
    expect((await request(app).post(`${PACK}/session/${id}/share`).send({ name: 'P', email: 'p@example.com', consent: true, phone: '555-0100' })).status).toBe(400);
    expect((await request(app).post(`${PACK}/session/${id}/share`).send({ name: 'P', email: 'p@example.com', consent: false })).status).toBe(400);
  });

  it('the ceiling is 503 DailyCeilingReached; a model error is a friendly 503 with its error_class', async () => {
    const w = world();
    const app = appWith(w);
    const id = await startedSession(w, app);
    w.store.calls = w.demo.dailyCalls;
    const capped = await request(app).post(`${PACK}/session/${id}/message`).send({ history: [], message: 'hi' });
    expect(capped.status).toBe(503);
    expect(capped.body.error_class).toBe('DailyCeilingReached');
    w.store.calls = 0;
    w.model.next.push('hang');
    const slow = await request(app).post(`${PACK}/session/${id}/message`).send({ history: [], message: 'hi' });
    expect(slow.status).toBe(503);
    expect(slow.body).toMatchObject({ error_class: 'TimeoutError' });
    expect(slow.body.error).not.toMatch(/timeout|abort|stack/i);
    expect(logs().some((l) => l.event === 'pack_demo_model_failed' && l.error_class === 'TimeoutError')).toBe(true);
  });

  it('a draft pack refuses the demo routes to the public', async () => {
    const w = world([draftPack()]);
    const app = appWith(w);
    const s = await w.sessionRows.insert({ field_lead_source_id: w.sources.rows[0].id, correlation_id: 'c' });
    expect((await request(app).post(`${PACK}/session/${s.id}/start`).send(form(w))).status).toBe(404);
  });
});

describe('/ali?s=<pack code>', () => {
  it('answers redirect_to the pack URL and opens no card session; the printed card still serves', async () => {
    const w = world();
    const app = appWith(w);
    const deps = { sources: w.sources, packs: w.packs, code: () => 'ins7ab' };
    await applyMint(await planMint([(readFixture('insurance.agencies.example.json') as unknown[])[0]], 'insurance', deps), deps);
    const res = await request(app).get(`${ALI_PUBLIC_BASE}/card?s=ins7ab`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ redirect_to: '/solutions/insurance?s=ins7ab' });
    expect(w.sessionRows.rows).toHaveLength(0);
    expect((await request(app).get(`${ALI_PUBLIC_BASE}/card?s=card`)).body.card).toBeDefined();
  });
});

describe('admin API', () => {
  it('requires an admin', async () => {
    const w = world();
    expect((await request(appWith(w)).get(PACKS_ADMIN_BASE)).status).toBe(401);
  });

  it('lists, gets, updates (400 with issues on a bad record), and refuses a duplicate create (409)', async () => {
    const w = world([draftPack()]);
    const app = appWith(w);
    const list = await request(app).get(PACKS_ADMIN_BASE).set('Authorization', ADMIN);
    expect(list.body.packs).toEqual([expect.objectContaining({ slug: 'insurance', status: 'draft', codes: 0 })]);
    const bad = await request(app).put(`${PACKS_ADMIN_BASE}/insurance`).set('Authorization', ADMIN).send({ ...draftPack(), flyer: { ...draftPack().flyer, headline: 'Try it free' } });
    expect(bad.status).toBe(400);
    expect(bad.body.issues.join()).toMatch(/banned pricing word/);
    const ok = await request(app).put(`${PACKS_ADMIN_BASE}/insurance`).set('Authorization', ADMIN).send(livePack());
    expect(ok.status).toBe(200);
    expect(w.packs.rows[0].status).toBe('live');
    expect((await request(app).post(PACKS_ADMIN_BASE).set('Authorization', ADMIN).send(draftPack())).status).toBe(409);
    expect((await request(app).get(`${PACKS_ADMIN_BASE}/nope`).set('Authorization', ADMIN)).status).toBe(404);
  });

  it('the flyer sheet lists the pack codes with distinct QR URLs; purge runs now', async () => {
    const w = world();
    const app = appWith(w);
    let i = 0;
    const deps = { sources: w.sources, packs: w.packs, code: () => `c${++i}x` };
    await applyMint(await planMint(readFixture('insurance.agencies.example.json'), 'insurance', deps), deps);
    const sheet = await request(app).get(`${PACKS_ADMIN_BASE}/insurance/flyer`).set('Authorization', ADMIN);
    expect(sheet.status).toBe(200);
    expect(sheet.body.flyers).toHaveLength(3);
    expect(new Set(sheet.body.flyers.map((f: { url: string }) => f.url)).size).toBe(3);
    const picked = await request(app).get(`${PACKS_ADMIN_BASE}/insurance/flyer?codes=c1x,zz9`).set('Authorization', ADMIN);
    expect(picked.body.flyers).toHaveLength(1);
    expect(picked.body.unknown_codes).toEqual(['zz9']);
    const purge = await request(app).post(`${PACKS_ADMIN_BASE}/purge-demos`).set('Authorization', ADMIN);
    expect(purge.body).toEqual({ purged: 0 });
    expect(w.knowledge.purges).toBe(1);
  });
});
