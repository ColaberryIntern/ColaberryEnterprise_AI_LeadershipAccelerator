import express from 'express';
import request from 'supertest';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import type { BridgeDeps } from '../../services/synapseConnect/connectLeadBridge';
import type { SignupDeps } from '../../services/synapseConnect/cardSignup';
import { SIGNUP_LINK_TTL_MS, signupLandingPath } from '../../services/synapseConnect/cardSignup';
import type { SessionDeps } from '../../services/synapseConnect/connectSessionService';
import { DEFAULT_ID, memoryStore } from '../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memorySessionStore } from '../../services/synapseConnect/__tests__/memorySessionStore';
import { ALI_PUBLIC_BASE, createAliPublicRouter } from '../aliPublicRoutes';
import { EXCHANGE_PER_SESSION } from '../aliExchangeRoutes';
import { SIGNUP_ERRORS } from '../aliSignupRoutes';
import { safeNextPath } from '../../utils/safeNextPath';
import * as bridgeModule from '../../services/synapseConnect/connectLeadBridge';

/**
 * SC8.3: POST /api/ali/session/:id/signup through the real router, mountSynapseConnect, cardSignup and connectLeadBridge,
 * with in-memory sessions, sources and leads. registerManager and requestMagicLink are recorded fakes here; their own
 * new options are tested in their suites, and the Postgres journey is connectSignup.integration.test.ts (CI).
 */
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const lines = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

interface FakeLead { id: number; email: string; data: Record<string, unknown> }

function appWith(opts: { enabled?: boolean; refuse?: boolean; accountThrows?: boolean; emailThrows?: boolean; emailRefused?: boolean } = {}) {
  const sources = memoryStore();
  const sessionStore = memorySessionStore();
  const sessions: SessionDeps = { sessions: sessionStore, sources: { store: sources, now: () => new Date('2026-12-28T18:00:00Z'), code: () => 'unused' } };
  const leads: FakeLead[] = [];
  const order: string[] = [];
  const links: Record<string, { lead: number; email: string }> = {};
  const bridge: BridgeDeps = {
    findByEmail: async (email) => (opts.refuse ? null : leads.find((l) => l.email === email) ?? null),
    findByPhone: async () => null,
    createLead: async (data) => {
      const lead: FakeLead = { id: 900 + leads.length, email: data.email, data: data as Record<string, unknown> };
      leads.push(lead);
      return { lead: { id: lead.id, update: async () => undefined }, isDuplicate: false };
    },
    entryPointFor: async (_s, method) => (opts.refuse ? null : { sourceId: 'reg-1', entryPointId: `ep-${method}` }),
    logActivity: async () => undefined,
    activityExists: async () => false,
  };
  const registerManager = jest.fn(async (input: Record<string, unknown>) => {
    order.push('account');
    if (opts.accountThrows) throw Object.assign(new Error('deadlock detected'), { name: 'SequelizeDatabaseError' });
    return { organization: { name: String(input.company || input.name) } };
  });
  const requestMagicLink = jest.fn(async (_email: string, _next: string, _o: unknown) => {
    order.push('email');
    if (opts.emailThrows) throw Object.assign(new Error('Mandrill 503'), { name: 'SmtpError' });
    return { success: !opts.emailRefused };
  });
  const signup: SignupDeps = {
    sessions, sourceById: (id) => sources.findById(id), bridge,
    linkSignup: async (sid, lead, email) => { order.push('link'); if (!(sid in links)) links[sid] = { lead, email }; else links[sid].email = email; },
    registerManager: registerManager as never,
    requestMagicLink: requestMagicLink as never,
    summarizeTaps: jest.fn(async () => undefined),
  };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ sessions, signup }) }, opts.enabled ?? true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  const newSession = async () => (await sessionStore.insert({ field_lead_source_id: DEFAULT_ID, correlation_id: '7c0e0000-0000-4000-8000-000000000002' })).id;
  return { app, leads, links, order, registerManager, requestMagicLink, newSession };
}

const url = (id: string) => `${ALI_PUBLIC_BASE}/session/${id}/signup`;
const body = (over: Record<string, unknown> = {}) => ({ name: 'Dana Reyes', email: 'Dana@Example.com', company: 'Reyes Builders', ...over });

describe('SC8.3 POST /session/:id/signup', () => {
  it('new person: one card_signup lead, the visit remembers it and the typed email, one quiet account, exactly one 15-minute link', async () => {
    const w = appWith();
    const sid = await w.newSession();
    const res = await request(w.app).post(url(sid)).send(body());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: true });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(w.leads).toHaveLength(1);
    expect(w.leads[0].data).toMatchObject({ form_type: 'card_signup', email: 'dana@example.com', consent_contact: false, source: 'synapse_connect' });
    expect(w.links[sid]).toEqual({ lead: w.leads[0].id, email: 'dana@example.com' });
    expect(w.order).toEqual(['link', 'account', 'email']);
    expect(w.registerManager).toHaveBeenCalledTimes(1);
    expect(w.registerManager.mock.calls[0][0]).toEqual({
      name: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders',
      accountType: 'enterprise_customer', signIn: true, sendWelcome: false, crmSync: false,
    });
    expect(w.requestMagicLink).toHaveBeenCalledTimes(1);
    expect(w.requestMagicLink.mock.calls[0]).toEqual(['dana@example.com', `/portal/client/card/${sid}`, { fresh: true, ttlMs: 15 * 60 * 1000, orgName: 'Reyes Builders' }]);
    expect(SIGNUP_LINK_TTL_MS).toBe(900000);
    expect(lines().some((l) => l.event === 'synapse_connect_signup_sent' && l.context.lead_id === w.leads[0].id)).toBe(true);
  });

  it('NF-6: the signup_sent line carries the caller\'s X-Correlation-ID, echoed in the response', async () => {
    const w = appWith();
    const sid = await w.newSession();
    const res = await request(w.app).post(url(sid)).set('X-Correlation-ID', 'corr-sc85-signup-0001').send(body());
    expect(res.status).toBe(200);
    expect(res.headers['x-correlation-id']).toBe('corr-sc85-signup-0001');
    const sent = lines().filter((l) => l.event === 'synapse_connect_signup_sent');
    expect(sent).toHaveLength(1);
    expect(sent[0].correlation_id).toBe('corr-sc85-signup-0001');
  });

  it('the landing path survives the magic link sanitizer (a path segment, never a query string)', () => {
    const sid = '5e550000-0000-4000-8000-00000000abcd';
    expect(safeNextPath(signupLandingPath(sid))).toBe(`/portal/client/card/${sid}`);
    expect(safeNextPath(`/portal/client?cs=${sid}`)).toBeNull();
  });

  it('the same email twice: still one lead, a second fresh link (the earlier one is replaced)', async () => {
    const w = appWith();
    const sid = await w.newSession();
    await request(w.app).post(url(sid)).send(body());
    const again = await request(w.app).post(url(sid)).send(body({ email: 'dana@example.com' }));
    expect(again.status).toBe(200);
    expect(w.leads).toHaveLength(1);
    expect(w.requestMagicLink).toHaveBeenCalledTimes(2);
    expect(w.requestMagicLink.mock.calls.every((c) => (c[2] as { fresh: boolean }).fresh === true)).toBe(true);
  });

  it('a bridge refusal stops everything: no account, no email', async () => {
    const w = appWith();
    const refuse = jest.spyOn(bridgeModule, 'bridgeToLead').mockResolvedValue({ outcome: 'refused', reason: 'invalid: email' });
    const res = await request(w.app).post(url(await w.newSession())).send(body());
    refuse.mockRestore();
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(SIGNUP_ERRORS.refused);
    expect(w.registerManager).not.toHaveBeenCalled();
    expect(w.requestMagicLink).not.toHaveBeenCalled();
  });

  it('the account failing after the lead: 502, the lead stays, no email, error class logged; a retry is safe', async () => {
    const w = appWith({ accountThrows: true });
    const sid = await w.newSession();
    const res = await request(w.app).post(url(sid)).send(body());
    expect(res.status).toBe(502);
    expect(res.body.error).toBe(SIGNUP_ERRORS.account_failed);
    expect(w.leads).toHaveLength(1);
    expect(w.requestMagicLink).not.toHaveBeenCalled();
    expect(lines().find((l) => l.event === 'synapse_connect_signup_account_failed')).toMatchObject({ error_class: 'SequelizeDatabaseError', outcome: 'partial' });
    await request(w.app).post(url(sid)).send(body());
    expect(w.leads).toHaveLength(1);
  });

  it('the email failing: 502 with "We could not send the email", logged with its class', async () => {
    const w = appWith({ emailThrows: true });
    const res = await request(w.app).post(url(await w.newSession())).send(body());
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('We could not send the email. Try again.');
    expect(lines().find((l) => l.event === 'synapse_connect_signup_email_failed')).toMatchObject({ error_class: 'SmtpError' });
  });

  it('a link that could not be issued (portal access off) is an email failure, not a silent success', async () => {
    const w = appWith({ emailRefused: true });
    const res = await request(w.app).post(url(await w.newSession())).send(body());
    expect(res.status).toBe(502);
    expect(lines().find((l) => l.event === 'synapse_connect_signup_email_failed')).toMatchObject({ error_class: 'PortalAccessDisabled' });
  });

  it('400 names fields only; unknown fields (a phone) refused; name and email at their limits pass, one over fails', async () => {
    const w = appWith();
    const sid = await w.newSession();
    const bad = await request(w.app).post(url(sid)).send(body({ email: 'not-an-email' }));
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: 'Check your email address.', fields: ['email'] });
    expect(JSON.stringify(bad.body)).not.toContain('not-an-email');
    expect((await request(w.app).post(url(sid)).send(body({ phone: '2145550100' }))).status).toBe(400);
    const longEmail = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`;
    expect(longEmail.length).toBeGreaterThan(255);
    expect((await request(w.app).post(url(sid)).send(body({ email: longEmail }))).body.fields).toEqual(['email']);
    const tooLongName = await request(w.app).post(url(sid)).send(body({ name: 'n'.repeat(121) }));
    expect(tooLongName.status).toBe(400);
    expect(tooLongName.body.fields).toEqual(['name']);
    expect((await request(w.app).post(url(sid)).send(body({ name: 'n'.repeat(120) }))).status).toBe(200);
    // A fresh visit (the first one has used Exchange's 5 per visit): an email of exactly 255 characters passes.
    const sid2 = await w.newSession();
    const maxEmail = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.com`;
    expect(maxEmail.length).toBe(255);
    expect((await request(w.app).post(url(sid2)).send(body({ email: maxEmail }))).status).toBe(200);
  });

  it('404 for an unknown or malformed visit; 404 for everything when the switch is off', async () => {
    const w = appWith();
    expect((await request(w.app).post(url('5e550000-0000-4000-8000-000000000999')).send(body())).status).toBe(404);
    expect((await request(w.app).post(url('nope')).send(body())).status).toBe(404);
    const off = appWith({ enabled: false });
    expect((await request(off.app).post(url(await off.newSession())).send(body())).status).toBe(404);
    expect(off.registerManager).not.toHaveBeenCalled();
  });

  it('429 after Exchange\'s per-visit limit', async () => {
    const w = appWith();
    const sid = await w.newSession();
    for (let i = 0; i < EXCHANGE_PER_SESSION; i++) await request(w.app).post(url(sid)).send(body());
    expect((await request(w.app).post(url(sid)).send(body())).status).toBe(429);
  });
});
