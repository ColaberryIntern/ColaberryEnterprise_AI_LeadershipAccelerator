import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import type { SessionDeps } from '../../services/synapseConnect/connectSessionService';
import { memoryStore } from '../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memorySessionStore } from '../../services/synapseConnect/__tests__/memorySessionStore';
import { draftPack, livePack, memoryPackStore } from '../../services/solutionPacks/__tests__/memoryPackWorld';
import type { PackStore } from '../../services/solutionPacks/packStore';
import { ALI_PUBLIC_BASE, createAliPublicRouter } from '../aliPublicRoutes';

/**
 * SP2.1: GET /api/ali/card carries solution_packs, the live Solution Packs in pack order, for the card's gold-star
 * options. Drafts never show (not even to an admin). A failed pack read is [] and one warning; the card still loads.
 * The pack demo opened from the card resumes the card's own session: no second connect_sessions row.
 */
const CARD = `${ALI_PUBLIC_BASE}/card`;
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const lines = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

function appWith(store: Pick<PackStore, 'list'> & Partial<PackStore>) {
  const sessions = memorySessionStore();
  const deps: SessionDeps = { sessions, sources: { store: memoryStore(), now: () => new Date('2026-12-31T18:00:00Z'), code: () => 'unused' } };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ sessions: deps, solutionPacks: { packs: { store: store as PackStore }, samplePhone: null } }) }, true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, sessions };
}

const packs = () => memoryPackStore([
  livePack({ slug: 'insurance-agencies', industry: 'insurance agency' }),
  draftPack({ slug: 'med-spas', industry: 'med spa' }),
  livePack({ slug: 'property-management', industry: 'property management' }),
]);

describe('GET /api/ali/card: solution_packs', () => {
  it('lists the live packs in pack order with the four card fields only', async () => {
    const store = packs();
    const { app } = appWith(store);
    const res = await request(app).get(`${CARD}?s=card`);
    expect(res.status).toBe(200);
    expect(res.body.solution_packs.map((p: { slug: string }) => p.slug)).toEqual(['insurance-agencies', 'property-management']);
    expect(res.body.solution_packs[0]).toEqual({
      slug: 'insurance-agencies', industry: 'insurance agency', headline: store.rows[0].flyer.headline, tagline: store.rows[0].names.promise,
    });
    expect(lines().find((l) => l.event === 'synapse_connect_card_served')?.context.packs).toBe(2);
  });

  it('a draft never shows, even to a signed-in admin', async () => {
    const { app } = appWith(memoryPackStore([draftPack({ slug: 'med-spas' })]));
    const admin = `Bearer ${jwt.sign({ sub: '11111111-1111-4111-8111-111111111111', email: 'admin@example.com', role: 'super_admin' }, env.jwtSecret)}`;
    const res = await request(app).get(`${CARD}?s=card`).set('Authorization', admin);
    expect(res.status).toBe(200);
    expect(res.body.solution_packs).toEqual([]);
  });

  it('no packs at all: the card is unchanged and solution_packs is empty', async () => {
    const { app } = appWith(memoryPackStore());
    const res = await request(app).get(CARD);
    expect(res.status).toBe(200);
    expect(res.body.card.tiles).toHaveLength(6);
    expect(res.body.solution_packs).toEqual([]);
    expect(lines().some((l) => l.event === 'synapse_connect_card_packs_failed')).toBe(false);
  });

  it('a failed pack read still serves the card, with [] and one warning carrying the error class', async () => {
    const { app, sessions } = appWith({ list: async () => { throw Object.assign(new Error('db down'), { errorClass: 'UpstreamUnavailable' }); } });
    const res = await request(app).get(`${CARD}?s=card`);
    expect(res.status).toBe(200);
    expect(res.body.session_id).toBe(sessions.rows[0].id);
    expect(res.body.solution_packs).toEqual([]);
    const warned = lines().filter((l) => l.event === 'synapse_connect_card_packs_failed');
    expect(warned).toHaveLength(1);
    expect(warned[0]).toMatchObject({ level: 'warn', outcome: 'partial', error_class: 'UpstreamUnavailable' });
  });

  it('idempotent: the card loaded twice on one visit gives the same packs and one session', async () => {
    const { app, sessions } = appWith(packs());
    const first = await request(app).get(`${CARD}?s=card`);
    const again = await request(app).get(`${CARD}?s=card&session=${first.body.session_id}`);
    expect(again.body.solution_packs).toEqual(first.body.solution_packs);
    expect(sessions.inserts).toBe(1);
  });

  it('the pack demo read on the card session resumes it: no new session row', async () => {
    const { app, sessions } = appWith(packs());
    const card = await request(app).get(`${CARD}?s=card`);
    const pack = await request(app).get(`/api/solutions/insurance-agencies?s=card&session=${card.body.session_id}`);
    expect(pack.status).toBe(200);
    expect(pack.body.session_id).toBe(card.body.session_id);
    expect(sessions.inserts).toBe(1);
  });
});
