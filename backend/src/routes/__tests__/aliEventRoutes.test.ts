import express from 'express';
import request from 'supertest';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import type { EventDeps } from '../../services/synapseConnect/connectEvents';
import { memorySessionStore } from '../../services/synapseConnect/__tests__/memorySessionStore';
import { memoryTapStore } from '../../services/synapseConnect/__tests__/memoryTapStore';
import { ALI_PUBLIC_BASE, createAliPublicRouter } from '../aliPublicRoutes';
import { EVENT_BATCHES_PER_SESSION_MINUTE } from '../aliEventRoutes';

/**
 * SC8.2: POST /api/ali/session/:id/events through the real router, mountSynapseConnect and the route's own limiters,
 * with in-memory sessions and taps (the Postgres store is covered by connectEvents.integration.test.ts in CI).
 */
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const lines = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

async function appWith(opts: { enabled?: boolean; failStore?: boolean } = {}) {
  const sessions = memorySessionStore();
  const s = await sessions.insert({ field_lead_source_id: 'fs-1', correlation_id: 'c-1' });
  const store = memoryTapStore();
  if (opts.failStore) store.count = async () => { throw Object.assign(new Error('connection reset'), { name: 'SequelizeConnectionError' }); };
  const events: EventDeps = { sessions: { sessions, sources: { store: {} as never, now: () => new Date(), code: () => '' } }, store };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ events }) }, opts.enabled ?? true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, store, sid: s.id };
}

const url = (id: string) => `${ALI_PUBLIC_BASE}/session/${id}/events`;
const batch = (from: number, n: number) => ({ taps: Array.from({ length: n }, (_, i) => ({ seq: from + i, name: 'tile_open', target: 'ai_training' })) });

describe('POST /api/ali/session/:id/events', () => {
  it('records a batch: 200 { accepted, dropped }, no-store, logged with the correlation id', async () => {
    const { app, store, sid } = await appWith();
    const res = await request(app).post(url(sid)).set('X-Correlation-ID', 'corr-events-0001').send(batch(1, 3));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ accepted: 3, dropped: 0 });
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(store.rows).toHaveLength(3);
    expect(lines().find((l) => l.event === 'synapse_connect_events_recorded')).toMatchObject({ correlation_id: 'corr-events-0001', context: { accepted: 3, batch: 3 } });
  });

  it('a replayed batch adds nothing', async () => {
    const { app, store, sid } = await appWith();
    await request(app).post(url(sid)).send(batch(1, 2));
    const again = await request(app).post(url(sid)).send(batch(1, 2));
    expect(again.body).toEqual({ accepted: 0, dropped: 0 });
    expect(store.rows).toHaveLength(2);
  });

  it('0 taps or 51 taps: 400 with field names only; nothing stored', async () => {
    const { app, store, sid } = await appWith();
    const empty = await request(app).post(url(sid)).send({ taps: [] });
    const big = await request(app).post(url(sid)).send(batch(1, 51));
    expect([empty.status, big.status]).toEqual([400, 400]);
    expect(empty.body).toEqual({ error: 'These taps could not be recorded.', fields: ['taps'] });
    expect(store.rows).toHaveLength(0);
  });

  it('typed text is refused: a sentence or an email as the target is 400, and the value is never logged', async () => {
    const { app, store, sid } = await appWith();
    const res = await request(app).post(url(sid)).send({ taps: [{ seq: 1, name: 'answer_sent', target: 'We run a construction company' }] });
    expect(res.status).toBe(400);
    expect(store.rows).toHaveLength(0);
    expect(JSON.stringify(lines())).not.toContain('construction company');
  });

  it('an unknown visit: 404', async () => {
    const { app } = await appWith();
    const res = await request(app).post(url('5e550000-0000-4000-8000-000000000999')).send(batch(1, 1));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'This visit has ended. Reload the card and try again.' });
  });

  it('a store failure: 500 with a plain message and the error class logged', async () => {
    const { app, sid } = await appWith({ failStore: true });
    const res = await request(app).post(url(sid)).send(batch(1, 1));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'These taps could not be recorded.' });
    expect(lines().find((l) => l.event === 'synapse_connect_events_failed')).toMatchObject({ level: 'error', error_class: 'SequelizeConnectionError' });
  });

  it('flag off: the route does not exist (404)', async () => {
    const { app, sid } = await appWith({ enabled: false });
    const res = await request(app).post(url(sid)).send(batch(1, 1));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  it(`more than ${EVENT_BATCHES_PER_SESSION_MINUTE} batches a minute on one visit: 429`, async () => {
    const { app, sid } = await appWith();
    for (let i = 0; i < EVENT_BATCHES_PER_SESSION_MINUTE; i += 1) {
      expect((await request(app).post(url(sid)).send(batch(1 + i, 1))).status).toBe(200);
    }
    const over = await request(app).post(url(sid)).send(batch(999, 1));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: 'Too many requests. Try again in a minute.' });
  });

  it('a sendBeacon-style body (application/json Blob, no correlation header) is accepted and gets a minted id', async () => {
    const { app, sid } = await appWith();
    const res = await request(app).post(url(sid)).set('Content-Type', 'application/json').send(JSON.stringify(batch(1, 1)));
    expect(res.status).toBe(200);
    expect(lines().find((l) => l.event === 'synapse_connect_events_recorded')?.correlation_id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
