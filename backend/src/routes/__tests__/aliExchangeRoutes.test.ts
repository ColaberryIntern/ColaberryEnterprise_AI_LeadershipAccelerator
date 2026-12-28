import express from 'express';
import request from 'supertest';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import type { BridgeDeps } from '../../services/synapseConnect/connectLeadBridge';
import type { ExchangeDeps } from '../../services/synapseConnect/cardExchange';
import type { SessionDeps } from '../../services/synapseConnect/connectSessionService';
import { DEFAULT_ID, memoryStore } from '../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memorySessionStore } from '../../services/synapseConnect/__tests__/memorySessionStore';
import { ALI_PUBLIC_BASE, createAliPublicRouter } from '../aliPublicRoutes';
import { EXCHANGE_PER_IP_HOUR, EXCHANGE_PER_SESSION } from '../aliExchangeRoutes';

/**
 * SC2.2a: POST /api/ali/session/:id/exchange through the real router, mountSynapseConnect, cardExchange and
 * connectLeadBridge, with in-memory sessions, field sources and leads (the Postgres version is
 * services/synapseConnect/__tests__/synapseConnectExchange.integration.test.ts, which runs in CI).
 */
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const logText = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).join('\n');
const lines = () => logText().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

interface FakeLead { id: number; email: string; data: Record<string, unknown>; stamps: Record<string, unknown> }

function appWith(opts: { enabled?: boolean; failCreate?: boolean } = {}) {
  const sources = memoryStore();
  const sessionStore = memorySessionStore();
  const sessions: SessionDeps = { sessions: sessionStore, sources: { store: sources, now: () => new Date('2026-12-28T18:00:00Z'), code: () => 'unused' } };
  const leads: FakeLead[] = [];
  const activities: Array<{ lead_id: number; metadata: Record<string, unknown> }> = [];
  const links: Record<string, number> = {};
  const bridge: BridgeDeps = {
    findByEmail: async (email) => leads.find((l) => l.email === email) ?? null,
    findByPhone: async () => null,
    createLead: async (data) => {
      if (opts.failCreate) throw Object.assign(new Error('connection reset'), { name: 'SequelizeConnectionError' });
      const lead: FakeLead = { id: 700 + leads.length, email: data.email, data: data as Record<string, unknown>, stamps: {} };
      leads.push(lead);
      return { lead: { id: lead.id, update: async (v: Record<string, unknown>) => { Object.assign(lead.stamps, v); } }, isDuplicate: false };
    },
    entryPointFor: async () => ({ sourceId: 'reg-1', entryPointId: 'ep-exchange' }),
    logActivity: async (p) => { activities.push({ lead_id: p.lead_id, metadata: p.metadata ?? {} }); },
    activityExists: async (leadId, cid) => activities.some((a) => a.lead_id === leadId && a.metadata.correlation_id === cid),
  };
  const exchange: ExchangeDeps = {
    sessions, sourceById: (id) => sources.findById(id), bridge,
    linkSession: async (sid, leadId) => { if (!(sid in links)) links[sid] = leadId; },
    summarizeTaps: jest.fn(async () => undefined),
  };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ sessions, exchange }) }, opts.enabled ?? true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  const newSession = async (sourceId = DEFAULT_ID) => (await sessionStore.insert({ field_lead_source_id: sourceId, correlation_id: '7c0e0000-0000-4000-8000-000000000001' })).id;
  return { app, leads, activities, links, newSession, summarize: exchange.summarizeTaps as jest.Mock };
}

const url = (id: string) => `${ALI_PUBLIC_BASE}/session/${id}/exchange`;
const body = (over: Record<string, unknown> = {}) => ({ name: 'Dana Reyes', email: 'Dana@Example.com', interests: ['ai_for_business'], updates: false, ...over });

describe('POST /api/ali/session/:id/exchange', () => {
  it('creates one lead attributed to the session source, links the session, answers only { shared: true }', async () => {
    const t = appWith();
    const sid = await t.newSession();
    const res = await request(t.app).post(url(sid)).send(body({ company: 'Reyes Freight', linkedin_url: 'https://www.linkedin.com/in/dana-reyes' }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ shared: true });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(t.leads).toHaveLength(1);
    expect(t.leads[0].data).toMatchObject({
      email: 'dana@example.com', source: 'synapse_connect', form_type: 'card_exchange', utm_campaign: 'printed-card',
      interest_area: 'ai_for_business', consent_contact: false, page_url: '/ali', company: 'Reyes Freight',
    });
    expect(t.leads[0].stamps).toMatchObject({ source_id: 'reg-1', entry_point_id: 'ep-exchange', linkedin_url: 'https://www.linkedin.com/in/dana-reyes' });
    expect(t.links[sid]).toBe(t.leads[0].id);
    expect(lines().find((l) => l.event === 'synapse_connect_exchange_shared')).toMatchObject({ outcome: 'success', context: { lead_outcome: 'created' } });
  });

  it('SC8.2: after the session is linked, the visit\'s taps are summarized once for the lead; a refused exchange summarizes nothing', async () => {
    const t = appWith();
    const sid = await t.newSession();
    await request(t.app).post(url(sid)).set('X-Correlation-ID', 'corr-exchange-taps1').send(body());
    expect(t.summarize).toHaveBeenCalledTimes(1);
    expect(t.summarize).toHaveBeenCalledWith(sid, 'corr-exchange-taps1');
    await request(t.app).post(url(sid)).send(body({ email: 'not-an-email' }));
    expect(t.summarize).toHaveBeenCalledTimes(1);
  });

  it('exchange twice creates one lead (the second attaches)', async () => {
    const t = appWith();
    const sid = await t.newSession();
    await request(t.app).post(url(sid)).send(body()).expect(200);
    await request(t.app).post(url(sid)).send(body({ email: ' dana@example.com ' })).expect(200);
    expect(t.leads).toHaveLength(1);
    expect(t.activities.map((a) => a.metadata.outcome)).toEqual(['created', 'attached']);
  });

  it('a retried request with the same correlation id adds no second activity', async () => {
    const t = appWith();
    const sid = await t.newSession();
    const cid = 'retry-0000-0000-abcd';
    await request(t.app).post(url(sid)).set('X-Correlation-ID', cid).send(body()).expect(200);
    await request(t.app).post(url(sid)).set('X-Correlation-ID', cid).send(body()).expect(200);
    expect(t.leads).toHaveLength(1);
    expect(t.activities).toHaveLength(1);
  });

  it('an offering inquiry carries its interest as primary, every interest on the activity, and the visitor\'s words', async () => {
    const t = appWith();
    const sid = await t.newSession();
    await request(t.app).post(url(sid)).send(body({ interests: ['speaking', 'training'], message: 'Our association meets in March.', updates: true })).expect(200);
    expect(t.leads[0].data).toMatchObject({ interest_area: 'speaking', message: 'Our association meets in March.', consent_contact: true });
    expect(t.activities[0].metadata.interests).toEqual(['speaking', 'training']);
  });

  it('the updates box alone sets consent: a missing box is a 400, false is no consent', async () => {
    const t = appWith();
    const sid = await t.newSession();
    const { updates: _omit, ...noBox } = body();
    expect((await request(t.app).post(url(sid)).send(noBox)).status).toBe(400);
    await request(t.app).post(url(sid)).send(body({ updates: false })).expect(200);
    expect(t.leads[0].data.consent_contact).toBe(false);
  });

  it('a bad email answers 400, creates nothing and never logs the value', async () => {
    const t = appWith();
    const sid = await t.newSession();
    const res = await request(t.app).post(url(sid)).send(body({ email: 'dana-at-example' }));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Check your email address.', fields: ['email'] });
    expect(t.leads).toHaveLength(0);
    expect(t.activities).toHaveLength(0);
    expect(logText()).not.toContain('dana-at-example');
  });

  it.each([
    ['an unknown field', { role: 'admin' }],
    ['no interests', { interests: [] }],
    ['an unknown interest', { interests: ['enterprise_deal'] }],
    ['a repeated interest', { interests: ['fde', 'fde'] }],
    ['a LinkedIn URL on another site', { linkedin_url: 'https://evil.example/in/dana' }],
    ['a LinkedIn URL over http', { linkedin_url: 'http://www.linkedin.com/in/dana' }],
    ['a name over 120 characters', { name: 'x'.repeat(121) }],
    ['a message over 1000 characters', { message: 'x'.repeat(1001) }],
    ['a phone number (not collected without permission to use it)', { phone: '214-555-0100' }],
    ['updates as a string', { updates: 'yes' }],
  ])('400 for %s, nothing created', async (_label, over) => {
    const t = appWith();
    const sid = await t.newSession();
    expect((await request(t.app).post(url(sid)).send(body(over))).status).toBe(400);
    expect(t.leads).toHaveLength(0);
  });

  it('boundaries: a 120-character name and a 1000-character message pass; blank optional fields are ignored', async () => {
    const t = appWith();
    const sid = await t.newSession();
    await request(t.app).post(url(sid)).send(body({ name: 'x'.repeat(120), message: 'm'.repeat(1000), linkedin_url: '', company: '' })).expect(200);
    expect(t.leads[0].data).toMatchObject({ phone: '', company: '' });
    expect(t.leads[0].stamps).not.toHaveProperty('linkedin_url');
  });

  it('the limits are the ticket\'s numbers: 5 per IP plus session, 60 per IP an hour', () => {
    expect(EXCHANGE_PER_SESSION).toBe(5);
    expect(EXCHANGE_PER_IP_HOUR).toBe(60);
  });

  it('a session whose field source no longer exists answers 404, not 500, and creates nothing', async () => {
    const t = appWith();
    const sid = await t.newSession('0f1e0000-0000-4000-8000-00000000dead');
    const res = await request(t.app).post(url(sid)).send(body());
    expect(res.status).toBe(404);
    expect(t.leads).toHaveLength(0);
  });

  it('an unknown or malformed session answers 404 and creates nothing', async () => {
    const t = appWith();
    expect((await request(t.app).post(url('5e550000-0000-4000-8000-0000000000ff')).send(body())).status).toBe(404);
    expect((await request(t.app).post(url('not-a-session')).send(body())).status).toBe(404);
    expect(t.leads).toHaveLength(0);
  });

  it(`the ${EXCHANGE_PER_SESSION + 1}th call in 15 minutes from one IP and session answers 429; a second session on the same IP does not`, async () => {
    const t = appWith();
    const sid = await t.newSession();
    for (let i = 0; i < EXCHANGE_PER_SESSION; i += 1) await request(t.app).post(url(sid)).send(body()).expect(200);
    const blocked = await request(t.app).post(url(sid)).send(body());
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: 'Too many submissions. Please try again in a few minutes.' });
    const other = await t.newSession();
    expect((await request(t.app).post(url(other)).send(body({ email: 'lee@example.com' }))).status).toBe(200);
  });

  it(`the IP-wide ceiling: after ${EXCHANGE_PER_IP_HOUR} calls across many sessions a fresh session answers 429`, async () => {
    const t = appWith();
    let n = 0;
    while (n < EXCHANGE_PER_IP_HOUR) {
      const sid = await t.newSession();
      for (let i = 0; i < EXCHANGE_PER_SESSION && n < EXCHANGE_PER_IP_HOUR; i += 1, n += 1) {
        await request(t.app).post(url(sid)).send(body({ email: `p${n}@example.com` })).expect(200);
      }
    }
    const fresh = await t.newSession();
    expect((await request(t.app).post(url(fresh)).send(body({ email: 'late@example.com' }))).status).toBe(429);
    expect(t.leads).toHaveLength(EXCHANGE_PER_IP_HOUR);
  });

  it('a database failure answers a plain 500 and logs the error class, never the details', async () => {
    const t = appWith({ failCreate: true });
    const sid = await t.newSession();
    const res = await request(t.app).post(url(sid)).send(body());
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Your details did not send. Try again.' });
    expect(lines().find((l) => l.event === 'synapse_connect_exchange_failed')).toMatchObject({ error_class: 'SequelizeConnectionError' });
    expect(logText()).not.toContain('dana@example.com');
  });

  it('the session keeps the first lead it was linked to', async () => {
    const t = appWith();
    const sid = await t.newSession();
    await request(t.app).post(url(sid)).send(body()).expect(200);
    await request(t.app).post(url(sid)).send(body({ email: 'second@example.com' })).expect(200);
    expect(t.leads).toHaveLength(2);
    expect(t.links[sid]).toBe(t.leads[0].id);
  });

  it('with the flag off the route does not exist', async () => {
    const t = appWith({ enabled: false });
    const sid = await t.newSession();
    expect((await request(t.app).post(url(sid)).send(body())).status).toBe(404);
    expect(t.leads).toHaveLength(0);
  });
});
