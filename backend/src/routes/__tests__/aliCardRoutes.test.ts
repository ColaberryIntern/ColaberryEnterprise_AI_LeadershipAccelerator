import express from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { CARD_CONTENT } from '../../services/synapseConnect/cardContent';
import { listIndustries } from '../../services/synapseConnect/expressLibrary';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import type { SessionDeps } from '../../services/synapseConnect/connectSessionService';
import { DEFAULT_ID, memoryStore } from '../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memorySessionStore } from '../../services/synapseConnect/__tests__/memorySessionStore';
import { memoryPackStore } from '../../services/solutionPacks/__tests__/memoryPackWorld';
import { ALI_PUBLIC_BASE, CARD_READS_PER_MINUTE, createAliPublicRouter } from '../aliPublicRoutes';

/**
 * SC2.1: GET /api/ali/card serves the card's content and opens (or resumes) the visitor's session. Flag off: 404.
 * Runs the real router through mountSynapseConnect with in-memory stores.
 */
const CARD = `${ALI_PUBLIC_BASE}/card`;
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const lines = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

function appWith(enabled = true) {
  const sources = memoryStore();
  const sessions = memorySessionStore();
  const deps: SessionDeps = { sessions, sources: { store: sources, now: () => new Date('2026-12-28T18:00:00Z'), code: () => 'unused' } };
  const app = express();
  // SP2.1: no packs, so the card is exactly the pre-pack card (the pack options have their own suite).
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ sessions: deps, solutionPacks: { packs: { store: memoryPackStore() } } }) }, enabled);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, sessions, sources };
}

describe('GET /api/ali/card', () => {
  it('serves the six tiles and the panels, opens a session, and is never cached', async () => {
    const { app, sessions } = appWith();
    const res = await request(app).get(`${CARD}?s=card`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.session_id).toBe(sessions.rows[0].id);
    expect(res.body.card.tiles.map((t: { label: string }) => t.label)).toEqual([
      'AI for your business', 'Become an FDE', 'Book me to speak', 'Train your team', "See what we've built", 'Partner with me',
    ]);
    expect(res.body.card.identity).toMatchObject({ name: 'Ali Muwwakkil', role: 'Managing Director and Forward Deployed Engineer' });
    expect(res.body.card.panels.speak.talks).toHaveLength(6);
    expect(res.body.card.panels.train.programs).toHaveLength(6);
    expect(res.body.card.panels.partner.kinds).toHaveLength(6);
    expect(res.body.card.powered_by).toBe('Powered by Synapse');
  });

  it('the card route twice for one visitor reuses the session', async () => {
    const { app, sessions } = appWith();
    const first = await request(app).get(`${CARD}?s=card`);
    const again = await request(app).get(`${CARD}?s=card&session=${first.body.session_id}`);
    expect(again.body.session_id).toBe(first.body.session_id);
    expect(sessions.inserts).toBe(1);
    expect(lines().filter((l) => l.event === 'synapse_connect_session_started')).toHaveLength(1);
    expect(lines().filter((l) => l.event === 'synapse_connect_card_served')).toHaveLength(2);
  });

  it('an unknown code (or none) attributes the session to the printed-card default', async () => {
    const { app, sessions } = appWith();
    await request(app).get(`${CARD}?s=zzz999`);
    await request(app).get(CARD);
    expect(sessions.rows.map((r) => r.field_lead_source_id)).toEqual([DEFAULT_ID, DEFAULT_ID]);
    const started = lines().filter((l) => l.event === 'synapse_connect_session_started');
    expect(started.map((l) => l.context.code_matched)).toEqual([false, false]);
  });

  it('every log line carries the correlation id the response returns', async () => {
    const { app } = appWith();
    const res = await request(app).get(`${CARD}?s=card`);
    const mine = lines().filter((l) => l.service === 'synapse-connect');
    expect(mine.length).toBe(2);
    mine.forEach((l) => expect(l.correlation_id).toBe(res.headers['x-correlation-id']));
  });

  it('flag off: 404 and no session', async () => {
    const { app, sessions } = appWith(false);
    expect((await request(app).get(`${CARD}?s=card`)).status).toBe(404);
    expect(sessions.inserts).toBe(0);
  });

  it.each([
    ['an unknown parameter', `${CARD}?s=card&email=a@b.co`],
    ['an over-long code', `${CARD}?s=${'a'.repeat(40)}`],
    ['a repeated code', `${CARD}?s=a&s=b`],
  ])('400 for %s, and nothing is written', async (_label, url) => {
    const { app, sessions } = appWith();
    expect((await request(app).get(url)).status).toBe(400);
    expect(sessions.inserts).toBe(0);
  });

  it('a store failure is a logged 500 with a plain sentence and no internals', async () => {
    const { app, sessions } = appWith();
    sessions.insert = async () => { throw new Error('connection terminated: password=hunter2'); };
    const res = await request(app).get(`${CARD}?s=card`);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|connection/);
    expect(lines().find((l) => l.event === 'synapse_connect_card_failed')).toMatchObject({ level: 'error', outcome: 'failure' });
  });

  it(`answers 429 after ${CARD_READS_PER_MINUTE} reads a minute from one address`, async () => {
    const { app } = appWith();
    for (let i = 0; i < CARD_READS_PER_MINUTE; i += 1) await request(app).get(CARD).expect(200);
    expect((await request(app).get(CARD)).status).toBe(429);
  });
});

describe('what the card asks of a visitor', () => {
  it('no panel asks for contact details: no field, key or action for an email or phone', () => {
    const json = JSON.stringify(CARD_CONTENT);
    expect(json).not.toMatch(/"(email|phone|contact|name_field|input)[a-z_]*":/i);
    expect(json).not.toMatch(/email or phone|your email|your phone/i);
    for (const panel of Object.values(CARD_CONTENT.panels)) {
      expect(Object.keys(panel).sort()).not.toContain('fields');
    }
  });

  it('every action is either a link or an inquiry interest, and links stay on known hosts', () => {
    const actions = Object.values(CARD_CONTENT.panels).flatMap((p) => ('actions' in p ? p.actions : []));
    expect(actions.length).toBeGreaterThan(0);
    for (const a of actions) {
      expect(Boolean(a.href) !== Boolean(a.interest)).toBe(true);
      if (a.href) expect(a.href).toMatch(/^(\/[a-z-]+(\?[a-z_=&-]+)?|https:\/\/training\.colaberry\.com\/)$/);
    }
  });

  it('icons are RemixIcon names, and the copy has no emoji', () => {
    CARD_CONTENT.tiles.forEach((t) => expect(t.icon).toMatch(/^ri-[a-z0-9-]+$/));
    expect(JSON.stringify(CARD_CONTENT)).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('the portrait is a same-site path to a square JPEG of at least 300 px that ships in frontend/public', () => {
    const url = CARD_CONTENT.identity.portrait_url;
    expect(url).toMatch(/^\/[a-z0-9-]+\.jpg$/);
    const file = path.join(__dirname, '../../../../frontend/public', String(url).slice(1));
    const bytes = fs.readFileSync(file);
    expect(bytes.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    // Find the first start-of-frame marker (SOF0 to SOF2) and read height then width.
    let i = 2;
    while (i < bytes.length && !(bytes[i] === 0xff && bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xc2)) i += 2 + bytes.readUInt16BE(i + 2);
    const [h, w] = [bytes.readUInt16BE(i + 5), bytes.readUInt16BE(i + 7)];
    expect(w).toBe(h);
    expect(w).toBeGreaterThanOrEqual(300);
  });
});

describe('the examples row (SC4.1)', () => {
  it('one example per library industry, in library order, each the industry\'s own sample sentence', () => {
    const lib = listIndustries();
    expect(CARD_CONTENT.question.samples).toEqual(lib.map((i) => ({ label: i.name, text: i.sampleAnswer })));
    expect(CARD_CONTENT.question.samples.length).toBeGreaterThanOrEqual(3);
  });
  it('the sentences follow the copy rules: no em dash, no "free", no emoji, no link', () => {
    for (const s of CARD_CONTENT.question.samples) {
      expect(s.text).not.toMatch(/\u2014/);
      expect(s.text).not.toMatch(/\bfree\b/i);
      expect(s.text).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(s.text).not.toMatch(/https?:|www\./i);
    }
  });
  it('is served by GET /api/ali/card', async () => {
    const res = await request(appWith().app).get(CARD);
    expect(res.status).toBe(200);
    expect(res.body.card.question.samples).toEqual(CARD_CONTENT.question.samples);
  });
});

describe('card performance: internal visits (an admin signed in on the same browser)', () => {
  const sign = (claims: object, secret = env.jwtSecret, opts: jwt.SignOptions = {}) =>
    `Bearer ${jwt.sign({ sub: '11111111-1111-4111-8111-111111111111', email: 'ali@colaberry.com', role: 'super_admin', ...claims }, secret, opts)}`;

  it.each([
    ['no token', undefined],
    ['a garbage token', 'Bearer not.a.jwt'],
    ['a token signed with another secret', sign({}, 'some-other-secret')],
    ['an expired admin token', sign({}, env.jwtSecret, { expiresIn: -10 })],
    ['a participant token', sign({ role: 'participant' })],
    ['a non-bearer scheme', 'Basic YWxpOnB3'],
  ])('%s: 200, the card as before, and the visit is NOT internal', async (_label, auth) => {
    const { app, sessions } = appWith();
    const req = request(app).get(`${CARD}?s=card`);
    const res = await (auth ? req.set('Authorization', auth) : req);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['card', 'session_id', 'solution_packs']);
    expect(res.body.solution_packs).toEqual([]);
    expect(sessions.rows[0]).toMatchObject({ is_internal: false, visit_count: 1 });
  });

  it('a valid admin token marks the visit internal, and the token never reaches a log line', async () => {
    const { app, sessions } = appWith();
    const token = sign({});
    const res = await request(app).get(`${CARD}?s=card`).set('Authorization', token);
    expect(res.status).toBe(200);
    expect(sessions.rows[0].is_internal).toBe(true);
    expect(lines().find((l) => l.event === 'synapse_connect_session_started')?.context.internal).toBe(true);
    const all = spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).join('\n');
    expect(all).not.toContain(token.slice(7));
  });

  it('a returning visit counts once more and stays internal after the admin signs out', async () => {
    const { app, sessions } = appWith();
    const first = await request(app).get(`${CARD}?s=card`).set('Authorization', sign({}));
    await request(app).get(`${CARD}?s=card&session=${first.body.session_id}`);
    expect(sessions.inserts).toBe(1);
    expect(sessions.rows[0]).toMatchObject({ is_internal: true, visit_count: 2 });
  });
});

describe('scanner visits (email link scanners and bots)', () => {
  const LI_ID = '00000000-0000-4000-8000-0000000011a1';
  function appWithLinkedIn() {
    const world = appWith();
    world.sources.rows.push({ ...world.sources.rows[0], id: LI_ID, slug: 'linkedin', code: 'li', name: 'LinkedIn', is_default: false, is_active: true, created_at: new Date(1) });
    return world;
  }
  const from = (ip: string) => ({ 'X-Forwarded-For': `${ip}, 198.51.100.200` });

  it('two different codes from one client within seconds: both sessions are marked scanner, the card still loads', async () => {
    const { app, sessions } = appWithLinkedIn();
    const a = await request(app).get(`${CARD}?s=card`).set(from('192.0.2.10'));
    const b = await request(app).get(`${CARD}?s=li`).set(from('192.0.2.10'));
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(sessions.rows.map((r) => [r.field_lead_source_id, r.is_scanner])).toEqual([[DEFAULT_ID, true], [LI_ID, true]]);
    expect(lines().find((l) => l.event === 'synapse_connect_scanner_burst_marked')?.context.marked).toBe(2);
  });

  it('the stored client key is an HMAC, and the IP appears in no row and no log line', async () => {
    const { app, sessions } = appWithLinkedIn();
    await request(app).get(`${CARD}?s=card`).set(from('192.0.2.10'));
    await request(app).get(`${CARD}?s=li`).set(from('198.51.100.7'));
    const [k1, k2] = sessions.rows.map((r) => r.client_key);
    expect(k1).toMatch(/^[0-9a-f]{32}$/);
    expect(k2).not.toBe(k1);
    expect(sessions.rows.map((r) => r.is_scanner)).toEqual([false, false]);
    const all = spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).join('\n') + JSON.stringify(sessions.rows);
    expect(all).not.toMatch(/192\.0\.2\.10|198\.51\.100\.7/);
  });

  it('the same code twice from one client is not a scanner', async () => {
    const { app, sessions } = appWithLinkedIn();
    await request(app).get(`${CARD}?s=li`).set(from('192.0.2.10'));
    await request(app).get(`${CARD}?s=li`).set(from('192.0.2.10'));
    expect(sessions.rows.map((r) => r.is_scanner)).toEqual([false, false]);
  });

  it('a known bot User-Agent is marked on its own, and the session log says scanner', async () => {
    const { app, sessions } = appWith();
    const res = await request(app).get(`${CARD}?s=card`).set('User-Agent', 'Mozilla/5.0 (compatible; Googlebot/2.1)');
    expect(res.status).toBe(200);
    expect(sessions.rows[0].is_scanner).toBe(true);
    expect(lines().find((l) => l.event === 'synapse_connect_session_started')?.context.scanner).toBe(true);
  });

  it('a detection failure never reaches the visitor: 200, the card, and a logged warning with its class', async () => {
    const { app, sessions } = appWith();
    sessions.markScannerBurst = async () => { throw Object.assign(new Error('statement timeout'), { name: 'SequelizeDatabaseError' }); };
    const res = await request(app).get(`${CARD}?s=card`).set(from('192.0.2.10'));
    expect(res.status).toBe(200);
    expect(res.body.session_id).toBe(sessions.rows[0].id);
    expect(lines().find((l) => l.event === 'synapse_connect_scanner_detect_failed')).toMatchObject({ level: 'warn', error_class: 'SequelizeDatabaseError' });
    expect(lines().find((l) => l.event === 'synapse_connect_card_served')).toBeDefined();
  });

  it('a resume with a bot User-Agent changes nothing', async () => {
    const { app, sessions } = appWith();
    const first = await request(app).get(`${CARD}?s=card`);
    await request(app).get(`${CARD}?s=card&session=${first.body.session_id}`).set('User-Agent', 'curl/8.4.0');
    expect(sessions.rows).toHaveLength(1);
    expect(sessions.rows[0]).toMatchObject({ is_scanner: false, visit_count: 2 });
  });
});

describe('server wiring', () => {
  it('server.ts mounts the public card router through the flag guard, above adminRoutes', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', '..', 'server.ts'), 'utf8');
    const mount = server.indexOf('mountSynapseConnect(app, { publicRouter: createAliPublicRouter()');
    expect(mount).toBeGreaterThan(0);
    expect(mount).toBeLessThan(server.indexOf('app.use(adminRoutes);'));
  });
});
