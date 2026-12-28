/**
 * SC9.2 (R5_DESIGN_NOTE.md D5) the draft intake routes, through the real requireParticipant (a signed JWT) and the
 * real requireOrgManager (models stubbed), with ONE in-memory draft table behind both the route store and SC9.1's real
 * promoteDraft, so "promote twice makes one intake" runs the actual claim-first code. The Postgres merge and claim
 * run in intakeDraft.integration.test.ts. Also pins that an account outside client companies keeps today's 403 on
 * /api/portal/client/* (the draft routes do not open the client portal; client_portals.enabled is never read here).
 */
const mockOrgFindOne = jest.fn();
const mockOrgFindByPk = jest.fn();
const mockMemberFindOne = jest.fn();
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a), findByPk: (...a: unknown[]) => mockOrgFindByPk(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: jest.fn(async () => null) },
  ClientMember: { findOne: jest.fn(async () => null) },
  ClientContract: { name: 'ClientContract' },
  ClientInvoice: { name: 'ClientInvoice' },
}));

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { makeIntakeDraftRouter } from '../clientIntakeDraftRoutes';
import clientPortalBillingRoutes from '../clientPortalBillingRoutes';
import { SAVE_FAILED } from '../../controllers/clientIntakeDraftController';
import { promoteDraft, type DraftDeps, type DraftRow, type DraftStore } from '../../services/synapseConnect/intakeDraft';
import type { DraftPortalStore } from '../../services/synapseConnect/intakeDraftPortalStore';
import { env } from '../../config/env';
/* eslint-enable import/first */

const as = (sub: string, extra: Record<string, unknown> = {}) =>
  `Bearer ${jwt.sign({ sub, role: 'participant', email: `${sub}@example.com`, ...extra }, env.jwtSecret, { expiresIn: '5m' })}`;
const URL = '/api/portal/org/intake-draft';
const PREFILL = { fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', process: 'Bids are retyped by hand.', hoursPerWeek: 9, peopleCount: 40 };
const REACH = { phone: '214-555-0100', callConsent: false, consentContact: true };

/** One draft table: the route store (findByEnrollment, saveSlice with a JSONB-style merge) and SC9.1's DraftStore. */
function table(seed: Partial<DraftRow>[]) {
  const rows = new Map<string, DraftRow>();
  seed.forEach((r, i) => {
    const row: DraftRow = { id: `d-${i + 1}`, enrollment_id: `e-${i + 1}`, org_id: 'org-1', lead_id: null, answers: {}, source_session_id: null,
      promoted_intake_id: null, promoting_at: null, promote_attempts: 0, ...r };
    rows.set(row.id, row);
  });
  const portal: DraftPortalStore = {
    async findByEnrollment(e) {
      const r = [...rows.values()].find((x) => x.enrollment_id === e);
      return r ? { id: r.id, org_id: r.org_id, answers: { ...r.answers }, promoted_intake_id: r.promoted_intake_id, source_session_id: r.source_session_id } : null;
    },
    async saveSlice(id, slice) {
      const r = rows.get(id);
      if (!r || r.promoted_intake_id) return false;
      r.answers = { ...r.answers, ...slice };
      return true;
    },
    async demoStarted(intakeId) { return intakeId === 'intake-demo'; },
  };
  const draftStore: DraftStore = {
    async insertOnce() { return false; },
    async find(id) { const r = rows.get(id); return r ? { ...r, answers: { ...r.answers } } : null; },
    async claim(id) {
      const r = rows.get(id);
      if (!r || r.promoted_intake_id || r.promoting_at || r.promote_attempts >= 3) return false;
      r.promoting_at = new Date(); r.promote_attempts += 1; return true;
    },
    async release(id) { const r = rows.get(id); if (r) r.promoting_at = null; },
    async record(id, intakeId) { const r = rows.get(id)!; r.promoted_intake_id = intakeId; r.promoting_at = null; },
  };
  return { rows, portal, draftStore };
}

function app(seed: Partial<DraftRow>[] = [{ answers: { ...PREFILL } }], over: { enabled?: boolean; createIntake?: jest.Mock } = {}) {
  const t = table(seed);
  const createIntake = over.createIntake ?? jest.fn(async () => 'intake-1');
  const deps: DraftDeps = {
    store: t.draftStore, loadCard: jest.fn(), loadPerson: jest.fn(), orgIdFor: jest.fn(), accountHasIntake: jest.fn(),
    existingIntakeFor: jest.fn(async () => null), createIntake,
  };
  const a = express();
  a.use(express.json());
  a.use(makeIntakeDraftRouter({ enabled: () => over.enabled ?? true, store: t.portal, promote: (id, cid) => promoteDraft(id, cid, deps) }));
  a.use(clientPortalBillingRoutes);
  return { a, ...t, createIntake };
}

let spies: jest.SpyInstance[];
beforeEach(() => {
  spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
  // e-1 and e-9 own org-1 and org-2; e-5 manages nothing.
  mockOrgFindOne.mockImplementation(async ({ where }: { where: { owner_enrollment_id: string } }) =>
    ({ 'e-1': { id: 'org-1' }, 'e-9': { id: 'org-2' } } as Record<string, { id: string }>)[where.owner_enrollment_id] ?? null);
  mockMemberFindOne.mockResolvedValue(null);
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

describe('auth matrix', () => {
  it('no session 401; an account that manages no company 403; switch off 404', async () => {
    const { a } = app();
    expect((await request(a).get(URL)).status).toBe(401);
    expect((await request(a).put(URL).send({ step: 'reach', answers: REACH })).status).toBe(401);
    expect((await request(a).post(`${URL}/promote`)).status).toBe(401);
    expect((await request(a).get(URL).set('Authorization', as('e-5'))).status).toBe(403);
    const off = app(undefined, { enabled: false }).a;
    expect((await request(off).get(URL).set('Authorization', as('e-1'))).status).toBe(404);
    expect((await request(off).put(URL).set('Authorization', as('e-1')).send({ step: 'reach', answers: REACH })).status).toBe(404);
  });

  it("another company's draft is 403 on read, save and send, and nothing changes", async () => {
    const { a, rows, createIntake } = app([{ enrollment_id: 'e-9', org_id: 'org-1', answers: { ...PREFILL } }]);
    const auth = as('e-9');
    expect((await request(a).get(URL).set('Authorization', auth)).status).toBe(403);
    expect((await request(a).put(URL).set('Authorization', auth).send({ step: 'reach', answers: REACH })).status).toBe(403);
    expect((await request(a).post(`${URL}/promote`).set('Authorization', auth)).status).toBe(403);
    expect(rows.get('d-1')!.answers).toEqual(PREFILL);
    expect(createIntake).not.toHaveBeenCalled();
  });

  it('an account outside client companies keeps the 403 on /api/portal/client/*', async () => {
    const { a } = app();
    const res = await request(a).get('/api/portal/client/billing').set('Authorization', as('e-5'));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Your account is not part of a client company');
  });

  it('a read-only view-as session can read but never save or send', async () => {
    const { a } = app();
    const ro = as('e-1', { read_only: true });
    expect((await request(a).get(URL).set('Authorization', ro)).status).toBe(200);
    expect((await request(a).put(URL).set('Authorization', ro).send({ step: 'reach', answers: REACH })).status).toBe(403);
    expect((await request(a).post(`${URL}/promote`).set('Authorization', ro)).status).toBe(403);
  });
});

describe('read and save, one step at a time', () => {
  it('no draft reads as { draft: null }; a draft reads with its steps and what is missing', async () => {
    expect((await request(app([]).a).get(URL).set('Authorization', as('e-1'))).body).toEqual({ draft: null });
    const res = await request(app().a).get(URL).set('Authorization', as('e-1'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.draft).toEqual({
      id: 'd-1', answers: PREFILL, missing: ['phone', 'consentContact'], complete: false, promoted: false,
      steps: [{ key: 'process', done: true }, { key: 'figures', done: true }, { key: 'about', done: true }, { key: 'reach', done: false }],
      stages: [{ key: 'card', label: 'Opened the card', done: false }, { key: 'signup', label: 'Signed up', done: true },
        { key: 'intake', label: 'Intake 3 of 4', done: false }, { key: 'demo', label: 'Demo not started', done: false }],
    });
  });

  it('SC9.3 stages: a draft from a card visit says so; once sent with a started demo, both read true', async () => {
    const fromCard = await request(app([{ answers: { ...PREFILL }, source_session_id: 's-1' }]).a).get(URL).set('Authorization', as('e-1'));
    expect(fromCard.body.draft.stages[0]).toEqual({ key: 'card', label: 'Opened the card', done: true });
    const sent = await request(app([{ answers: { ...PREFILL, ...REACH }, promoted_intake_id: 'intake-demo' }]).a).get(URL).set('Authorization', as('e-1'));
    expect(sent.body.draft.stages.slice(2)).toEqual([{ key: 'intake', label: 'Intake sent', done: true }, { key: 'demo', label: 'Demo started', done: true }]);
    const sentNoDemo = await request(app([{ answers: { ...PREFILL, ...REACH }, promoted_intake_id: 'intake-0' }]).a).get(URL).set('Authorization', as('e-1'));
    expect(sentNoDemo.body.draft.stages[3]).toEqual({ key: 'demo', label: 'Demo not started', done: false });
  });

  it('each step saves its slice and survives a reload; the same PUT twice leaves one state', async () => {
    const { a, rows } = app();
    const auth = as('e-1');
    const first = await request(a).put(URL).set('Authorization', auth).send({ step: 'figures', answers: { peopleCount: 6, hoursPerWeek: 12.5, requiredReturn: 'hours back' } });
    expect(first.status).toBe(200);
    expect(first.body.draft.answers).toMatchObject({ peopleCount: 6, hoursPerWeek: 12.5, requiredReturn: 'hours back', process: PREFILL.process });
    const afterOnce = { ...rows.get('d-1')!.answers };
    const second = await request(a).put(URL).set('Authorization', auth).send({ step: 'figures', answers: { peopleCount: 6, hoursPerWeek: 12.5, requiredReturn: 'hours back' } });
    expect(second.body).toEqual(first.body);
    expect(rows.get('d-1')!.answers).toEqual(afterOnce);
    expect((await request(a).get(URL).set('Authorization', auth)).body.draft.answers).toEqual(afterOnce);
  });

  it('saving the last step makes the draft complete: the meter is the completeness rule', async () => {
    const { a } = app();
    const res = await request(a).put(URL).set('Authorization', as('e-1')).send({ step: 'reach', answers: REACH });
    expect(res.status).toBe(200);
    expect(res.body.draft.missing).toEqual([]);
    expect(res.body.draft.complete).toBe(true);
    expect(res.body.draft.steps.every((s: { done: boolean }) => s.done)).toBe(true);
  });

  it.each([
    ['an empty required answer', { step: 'process', answers: { process: '   ' } }, 'process'],
    ['an oversized answer', { step: 'process', answers: { process: 'x'.repeat(5001) } }, 'process'],
    ['a field from another step', { step: 'figures', answers: { phone: '214-555-0100' } }, 'phone'],
    ['consent left unticked', { step: 'reach', answers: { phone: '214-555-0100', consentContact: false } }, 'consentContact'],
    ['an unknown step', { step: 'email', answers: {} }, 'step'],
  ])('400 for %s, naming the field and never echoing a value', async (_n, body, field) => {
    const { a, rows } = app();
    const res = await request(a).put(URL).set('Authorization', as('e-1')).send(body);
    expect(res.status).toBe(400);
    expect(res.body.fields).toContain(field);
    expect(JSON.stringify(res.body)).not.toContain('xxxxx');
    expect(rows.get('d-1')!.answers).toEqual(PREFILL);
  });

  it('no draft: a save is 404; after sending, a save is 409 and changes nothing', async () => {
    expect((await request(app([]).a).put(URL).set('Authorization', as('e-1')).send({ step: 'reach', answers: REACH })).status).toBe(404);
    const { a, rows } = app([{ answers: { ...PREFILL, ...REACH }, promoted_intake_id: 'intake-0' }]);
    const res = await request(a).put(URL).set('Authorization', as('e-1')).send({ step: 'process', answers: { process: 'Changed' } });
    expect(res.status).toBe(409);
    expect(rows.get('d-1')!.answers.process).toBe(PREFILL.process);
  });
});

describe('sending (promotion)', () => {
  it('a complete draft sends once; sending again answers the same intake and creates nothing more', async () => {
    const { a, createIntake } = app([{ answers: { ...PREFILL, ...REACH } }]);
    const auth = as('e-1');
    const one = await request(a).post(`${URL}/promote`).set('Authorization', auth);
    const two = await request(a).post(`${URL}/promote`).set('Authorization', auth);
    expect(one.status).toBe(200);
    expect(one.body).toEqual({ intakeId: 'intake-1' });
    expect(two.body).toEqual({ intakeId: 'intake-1' });
    expect(createIntake).toHaveBeenCalledTimes(1);
    expect((await request(a).get(URL).set('Authorization', auth)).body.draft.promoted).toBe(true);
  });

  it('an incomplete draft is 400 with what is missing, and creates nothing', async () => {
    const { a, createIntake } = app();
    const res = await request(a).post(`${URL}/promote`).set('Authorization', as('e-1'));
    expect(res.status).toBe(400);
    expect(res.body.missing).toEqual(['phone', 'consentContact']);
    expect(createIntake).not.toHaveBeenCalled();
  });

  it('a failed create is 502 "That did not save. Try again." and keeps every answer; the next try sends', async () => {
    const createIntake = jest.fn().mockRejectedValueOnce(Object.assign(new Error('basecamp down'), { name: 'UpstreamUnavailable' })).mockResolvedValue('intake-2');
    const { a, rows } = app([{ answers: { ...PREFILL, ...REACH } }], { createIntake });
    const auth = as('e-1');
    const bad = await request(a).post(`${URL}/promote`).set('Authorization', auth);
    expect(bad.status).toBe(502);
    expect(bad.body.error).toBe(SAVE_FAILED);
    expect(rows.get('d-1')!.answers).toEqual({ ...PREFILL, ...REACH });
    expect(rows.get('d-1')!.promoted_intake_id).toBeNull();
    expect((await request(a).post(`${URL}/promote`).set('Authorization', auth)).body).toEqual({ intakeId: 'intake-2' });
  });

  it('a send already in flight is 409; three failed tries stop with a message to email us', async () => {
    const inflight = app([{ answers: { ...PREFILL, ...REACH }, promoting_at: new Date(), promote_attempts: 1 }]);
    expect((await request(inflight.a).post(`${URL}/promote`).set('Authorization', as('e-1'))).status).toBe(409);
    const capped = app([{ answers: { ...PREFILL, ...REACH }, promote_attempts: 3 }]);
    const res = await request(capped.a).post(`${URL}/promote`).set('Authorization', as('e-1'));
    expect(res.status).toBe(502);
    expect(res.body.error).toContain('info@colaberry.com');
    expect(capped.createIntake).not.toHaveBeenCalled();
  });

  it('NF-6: a save logs one line with the caller\'s correlation id, echoed back', async () => {
    const { a } = app();
    const cid = '0b3c2b9e-1d5a-4c1e-9a77-2f1f6b1d8e44';
    const res = await request(a).put(URL).set('Authorization', as('e-1')).set('X-Correlation-ID', cid).send({ step: 'reach', answers: REACH });
    expect(res.headers['x-correlation-id']).toBe(cid);
    const lines = spies.flatMap((s) => s.mock.calls.map((c) => String(c[0])))
      .filter((l) => l.includes('synapse_connect_draft_saved')).map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0].correlation_id).toBe(cid);
    expect(JSON.stringify(lines[0])).not.toContain('214-555-0100');
  });

  it('a store error is a plain 500 with the error class logged', async () => {
    const { a } = app();
    const broken = express();
    broken.use(express.json());
    broken.use(makeIntakeDraftRouter({ enabled: () => true, store: { findByEnrollment: async () => { throw Object.assign(new Error('db gone'), { name: 'SequelizeConnectionError' }); }, saveSlice: async () => true, demoStarted: async () => false } }));
    const res = await request(broken).get(URL).set('Authorization', as('e-1'));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: SAVE_FAILED });
    const line = spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).find((l) => l.includes('synapse_connect_draft_route_failed'));
    expect(JSON.parse(line!).error_class).toBe('SequelizeConnectionError');
    void a;
  });
});
