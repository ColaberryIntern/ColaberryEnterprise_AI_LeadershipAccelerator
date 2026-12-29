/**
 * SC6.4 integration tier: the follow-up send against real Postgres, through the real send claim (sequelizeReviewStore)
 * and the real email ledger (sendOnce on email_send_ledger). Only the wire is fake: a jest function stands where Mandrill
 * would be, so nothing is ever sent. What this proves that the memory store cannot: a double tap sends once, of ten racing
 * claims exactly one wins, an edit after approval blocks the send until approved again, a failed send leaves the contact
 * ready and the retry sends once, and a crash after the email left is marked sent without a second email.
 *
 * Running it: CI's integration tier gives this suite its own database. Locally:
 *   DATABASE_URL=postgres://postgres:pw@localhost:55455/postgres npx jest followUpSender.integration
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates tables and rows.
 */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { preparedReview, BASE_URL } from './memoryReviewStore';
import type { SendFn } from '../followUpSender';
import type { StoredCard, StoredReview } from '../reviewCard';

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[followUpSender.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the follow-up sends once unless it ran.');
}

const SOURCE = '0f1e0000-0000-4000-8000-0000000000b4';
const APPROVER = '11111111-1111-4111-8111-111111111111';
type Wire = jest.Mock<Promise<{ ok: boolean; errorClass?: string; error?: string; messageId?: string }>, []>;

describeIfDb('followUpSender against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let store: typeof import('../reviewStore').sequelizeReviewStore;
  let sender: typeof import('../followUpSender');
  let sendOnce: typeof import('../../email/idempotentSend').sendOnce;
  let keyOf: typeof import('../../email/idempotencyKey').computeIdempotencyKey;
  let seq = 0;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    ({ sequelizeReviewStore: store } = await import('../reviewStore'));
    sender = await import('../followUpSender');
    ({ sendOnce } = await import('../../email/idempotentSend'));
    ({ computeIdempotencyKey: keyOf } = await import('../../email/idempotencyKey'));
    const { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } = await import('../../../db/ensureSynapseConnectSchema');
    const { ensureEmailSendLedgerSchema } = await import('../../../db/ensureEmailSendLedgerSchema');
    await sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    for (const q of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) await sequelize.query(q);
    await ensureEmailSendLedgerSchema();
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, 'send-breakfast', 'sd01', 'the Plano Builders Breakfast', 'event', gen_random_uuid(), false, true, NOW(), NOW())`, { replacements: { id: SOURCE } });
  });
  afterAll(async () => { await sequelize.close(); });

  let logSpy: jest.SpyInstance;
  beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
  afterEach(() => { logSpy.mockRestore(); });

  /** A ready contact with a prepared card (the unit tests' fixture), approved at revision 1 unless told otherwise. */
  async function prepared(approve = true): Promise<string> {
    seq += 1;
    const id = `c0de0000-0000-4000-8000-${String(300 + seq).padStart(12, '0')}`;
    const r = preparedReview();
    const k = r.card!;
    // Each card needs its own token (unique index; 'S' keeps this suite apart from the review suite's), and the body carries that card's own link.
    const token = `S${'T'.repeat(17)}${String(seq).padStart(4, '0')}`;
    const body = k.body.split(`/ali/p/${k.token}`).join(`/ali/p/${token}`);
    await sequelize.query(
      `INSERT INTO connect_contacts (id, capture_id, field_lead_source_id, capture_method, correlation_id, name, company, email, industry_id, interests, fit, status)
       VALUES (:id, :cap, :src, 'manual', gen_random_uuid(), :name, :company, :email, 'construction', '["training"]', CAST(:fit AS JSONB), 'ready')`,
      { replacements: { id, cap: `cap-sd-${seq}`, src: SOURCE, name: r.name, company: r.company, email: `jordan${seq}@brightline.example`, fit: JSON.stringify(r.fit) } });
    await sequelize.query(
      `INSERT INTO connect_cards (contact_id, token, greeting, met_at, recipient, research, content_hash, followup_subject, followup_body, revision, expires_at)
       VALUES (:id, :token, :greeting, :met, CAST(:recipient AS JSONB), CAST(:research AS JSONB), :hash, :subject, :body, 1, :exp)`,
      { replacements: { id, token, greeting: k.recipient.greeting, met: k.recipient.metAt, recipient: JSON.stringify(k.recipient),
        research: JSON.stringify({ statements: k.statements, website: k.website, reason: null }), hash: k.content_hash, subject: k.subject, body, exp: k.expires_at } });
    if (approve) expect(await approveFor(id, 1, APPROVER)).toBe(true);
    return id;
  }
  const loaded = async (id: string) => (await store.load(id)) as StoredReview & { card: StoredCard };
  const row = async (id: string) => ((await sequelize.query(
    `SELECT c.status, k.revision, k.approved_revision, k.send_claim, k.sent_at, k.send_error FROM connect_contacts c JOIN connect_cards k ON k.contact_id = c.id WHERE c.id = :id`,
    { replacements: { id }, type: QueryTypes.SELECT })) as Array<Record<string, unknown>>)[0];
  const ledger = async (eventId: string) => (await sequelize.query(
    'SELECT status, attempts FROM email_send_ledger WHERE business_event_id = :e', { replacements: { e: eventId }, type: QueryTypes.SELECT })) as Array<Record<string, unknown>>;

  /** sendFirstContactAsAli's ledger half with a fake wire: same key, same sendOnce, no relay. */
  function fakeSend(wire: Wire): SendFn {
    return async (input) => sendOnce(
      { recipient: input.recipient, subject: input.subject, businessEventId: input.businessEventId, idempotencyKey: keyOf(input.recipient, input.subject, input.businessEventId) },
      wire);
  }
  const ok = (): Wire => jest.fn(async () => ({ ok: true, messageId: 'm-1' }));
  const deps = (wire: Wire) => ({ store, send: fakeSend(wire), baseUrl: BASE_URL });

  /** The contact's current email: what Ali's screen shows, so approve and claim run for the address on file. */
  const emailOf = async (id: string): Promise<string | null> => (((await sequelize.query('SELECT email FROM connect_contacts WHERE id = :id',
    { replacements: { id }, type: QueryTypes.SELECT })) as Array<{ email: string | null }>)[0]?.email ?? null);
  const approveFor = async (id: string, revision: number, by: string | null): Promise<boolean> => store.approve(id, revision, by, await emailOf(id));
  const claimFor = async (id: string, revision: number, claim: string, stale: number): Promise<boolean> => store.claimSend(id, revision, claim, stale, String(await emailOf(id)));

  it('a double tap sends once: one email, one sent ledger row, the card sent and the contact sent', async () => {
    const id = await prepared();
    const r = await loaded(id);
    const wire = ok();
    const results = await Promise.all([sender.sendApprovedFollowUp(r, 1, deps(wire)), sender.sendApprovedFollowUp(r, 1, deps(wire))]);
    expect(results.map((x) => x.kind).sort()).toEqual(['busy', 'sent']);
    expect(wire).toHaveBeenCalledTimes(1);
    expect(await ledger(sender.followUpEventId(id, 1))).toEqual([{ status: 'sent', attempts: 1 }]);
    expect(await row(id)).toMatchObject({ status: 'sent', send_claim: null, send_error: null });
    expect((await row(id)).sent_at).not.toBeNull();
    // A third tap after it went out finds the card sent and claims nothing.
    expect(await sender.sendApprovedFollowUp(await loaded(id), 1, deps(wire))).toEqual({ kind: 'busy' });
    expect(wire).toHaveBeenCalledTimes(1);
  });

  it('of ten claims racing on one approved card, exactly one wins', async () => {
    const id = await prepared();
    const wins = await Promise.all(Array.from({ length: 10 }, (_, i) => claimFor(id, 1, `claim-${i}`, sender.SEND_STALE_MINUTES)));
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect((await row(id)).send_claim).toBe(`claim-${wins.indexOf(true)}`);
  });

  it('an edit after approval blocks the send until the new revision is approved', async () => {
    const id = await prepared();
    const r = await loaded(id);
    expect(await store.saveDraft(id, 1, { subject: r.card.subject, body: `${r.card.body}\nLet me know.`, revision: 2, content_hash: 'e'.repeat(64) })).toBe(true);
    const wire = ok();
    expect(await sender.sendApprovedFollowUp(r, 1, deps(wire))).toEqual({ kind: 'busy' });
    expect(await sender.sendApprovedFollowUp(await loaded(id), 2, deps(wire))).toEqual({ kind: 'busy' });
    expect(wire).not.toHaveBeenCalled();
    expect(await approveFor(id, 2, APPROVER)).toBe(true);
    expect(await sender.sendApprovedFollowUp(await loaded(id), 2, deps(wire))).toEqual({ kind: 'sent' });
    expect(await ledger(sender.followUpEventId(id, 2))).toEqual([{ status: 'sent', attempts: 1 }]);
    expect(await ledger(sender.followUpEventId(id, 1))).toEqual([]);
  });

  it('a send that fails leaves the contact ready with the error shown; the retry sends once', async () => {
    const id = await prepared();
    const wire: Wire = jest.fn()
      .mockResolvedValueOnce({ ok: false, errorClass: 'UpstreamUnavailable', error: 'relay 503' })
      .mockResolvedValueOnce({ ok: true, messageId: 'm-2' });
    expect(await sender.sendApprovedFollowUp(await loaded(id), 1, deps(wire))).toEqual({ kind: 'failed', errorClass: 'UpstreamUnavailable' });
    expect(await row(id)).toMatchObject({ status: 'ready', send_claim: null, sent_at: null, send_error: 'UpstreamUnavailable', approved_revision: 1 });
    expect(await ledger(sender.followUpEventId(id, 1))).toEqual([{ status: 'failed', attempts: 1 }]);
    expect(await sender.sendApprovedFollowUp(await loaded(id), 1, deps(wire))).toEqual({ kind: 'sent' });
    expect(wire).toHaveBeenCalledTimes(2);
    expect(await ledger(sender.followUpEventId(id, 1))).toEqual([{ status: 'sent', attempts: 2 }]);
    expect(await row(id)).toMatchObject({ status: 'sent', send_error: null });
  });

  it('a crash after the email left: the ledger answers already_sent and the card is marked sent with no second email', async () => {
    const id = await prepared();
    const r = await loaded(id);
    const wire = ok();
    await fakeSend(wire)({ recipient: String(r.email), subject: r.card.subject, body: 'x', businessEventId: sender.followUpEventId(id, 1) });
    expect(await sender.sendApprovedFollowUp(r, 1, deps(wire))).toEqual({ kind: 'sent' });
    expect(wire).toHaveBeenCalledTimes(1);
    expect(await row(id)).toMatchObject({ status: 'sent' });
  });

  it('a claim left by a crash is taken over after the stale window, never before; edits and approvals wait while it is held', async () => {
    const id = await prepared();
    expect(await claimFor(id, 1, 'crashed', sender.SEND_STALE_MINUTES)).toBe(true);
    expect(await claimFor(id, 1, 'second', sender.SEND_STALE_MINUTES)).toBe(false);
    expect(await approveFor(id, 1, APPROVER)).toBe(false);
    expect(await store.saveDraft(id, 1, { subject: 's', body: 'b', revision: 2, content_hash: 'f'.repeat(64) })).toBe(false);
    expect(await store.markSent(id, 'second')).toBe(false);
    expect(await store.releaseSend(id, 'second', 'X')).toBe(false);
    await sequelize.query(`UPDATE connect_cards SET updated_at = NOW() - interval '11 minutes' WHERE contact_id = :id`, { replacements: { id } });
    expect(await claimFor(id, 1, 'second', sender.SEND_STALE_MINUTES)).toBe(true);
    expect(await store.markSent(id, 'second')).toBe(true);
    expect(await row(id)).toMatchObject({ status: 'sent', send_claim: null });
  });

  /** The real approve-send route over the real store, with only the wire faked; real guards with an invented operator session. */
  async function routeApp(wire: Wire) {
    const { env } = await import('../../../config/env');
    const { createConnectReviewRouter } = await import('../../../routes/admin/connectReviewRoutes');
    const app = express();
    app.use(express.json());
    app.use(createConnectReviewRouter(store, { baseUrl: BASE_URL, now: () => new Date(), send: fakeSend(wire) }));
    const auth = `Bearer ${jwt.sign({ sub: APPROVER, email: 'ali@colaberry.com', role: 'super_admin' }, env.jwtSecret)}`;
    const url = (id: string) => `/api/admin/connect/contacts/${id}/card`;
    return {
      get: (id: string) => request(app).get(url(id)).set('Authorization', auth),
      edit: (id: string, body: object) => request(app).patch(url(id)).set('Authorization', auth).send(body),
      send: async (id: string) => request(app).post(`${url(id)}/approve-send`).set('Authorization', auth).send({ revision: 1, email: await emailOf(id) }),
    };
  }
  const age = (id: string, minutes: number) => sequelize.query(`UPDATE connect_cards SET updated_at = NOW() - make_interval(mins => :m) WHERE contact_id = :id`, { replacements: { id, m: minutes } });

  it('through the route: an interrupted send holds the card only until the stale window, then Try sending again sends once', async () => {
    delete process.env.SYNAPSE_CONNECT_OPERATORS;
    const id = await prepared();
    expect(await claimFor(id, 1, 'crashed-mid-send', sender.SEND_STALE_MINUTES)).toBe(true); // claimed, never settled
    const wire = ok();
    const app = await routeApp(wire);
    const early = await app.send(id);
    expect(early.status).toBe(409);
    expect(early.body.error_class).toBe('Sending');
    expect((await app.get(id)).body.review).toMatchObject({ sending: true, send_error: null });
    await age(id, sender.SEND_STALE_MINUTES + 1);
    expect((await app.get(id)).body.review).toMatchObject({ sending: false, send_error: 'Interrupted', sent_at: null });
    const r = await loaded(id);
    expect((await app.edit(id, { revision: 1, subject: r.card.subject, body: `${r.card.body}\nLet me know.` })).body.error_class).toBe('Interrupted');
    const late = await app.send(id);
    expect(late.status).toBe(200);
    expect(late.body).toMatchObject({ outcome: 'sent', review: { sending: false, send_error: null, contact: { status: 'sent' } } });
    expect(wire).toHaveBeenCalledTimes(1);
    expect(await ledger(sender.followUpEventId(id, 1))).toEqual([{ status: 'sent', attempts: 1 }]);
    expect((await app.send(id)).body.error_class).toBe('Sent');
    expect(wire).toHaveBeenCalledTimes(1);
  });

  it('through the route: if the interrupted send had already gone out, Try sending again marks it sent and sends nothing', async () => {
    delete process.env.SYNAPSE_CONNECT_OPERATORS;
    const id = await prepared();
    const r = await loaded(id);
    const wire = ok();
    expect(await claimFor(id, 1, 'crashed-after-send', sender.SEND_STALE_MINUTES)).toBe(true);
    await fakeSend(wire)({ recipient: String(r.email), subject: r.card.subject, body: 'x', businessEventId: sender.followUpEventId(id, 1) }); // the email left
    await age(id, sender.SEND_STALE_MINUTES + 1);
    const app = await routeApp(wire);
    expect((await app.send(id)).body).toMatchObject({ outcome: 'sent', review: { contact: { status: 'sent' } } });
    expect(wire).toHaveBeenCalledTimes(1);
    expect(await ledger(sender.followUpEventId(id, 1))).toEqual([{ status: 'sent', attempts: 1 }]);
  });

  it('nothing is claimed for an unapproved, expired, already sent, or not-ready card', async () => {
    const unapproved = await prepared(false);
    expect(await claimFor(unapproved, 1, 'a', 10)).toBe(false);
    const expired = await prepared();
    await sequelize.query(`UPDATE connect_cards SET expires_at = NOW() - interval '1 minute' WHERE contact_id = :id`, { replacements: { id: expired } });
    expect(await claimFor(expired, 1, 'b', 10)).toBe(false);
    const sentReady = await prepared();
    await sequelize.query('UPDATE connect_cards SET sent_at = NOW() WHERE contact_id = :id', { replacements: { id: sentReady } });
    expect(await claimFor(sentReady, 1, 'd', 10)).toBe(false);
    const notReady = await prepared();
    await sequelize.query(`UPDATE connect_contacts SET status = 'preparing' WHERE id = :id`, { replacements: { id: notReady } });
    expect(await claimFor(notReady, 1, 'c', 10)).toBe(false);
  });
});
