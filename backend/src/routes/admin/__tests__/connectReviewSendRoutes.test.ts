import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import type { Deps } from '../../../services/synapseConnect/leadSourceService';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memoryContactDeps } from '../../../services/synapseConnect/__tests__/memoryContactDeps';
import { BASE_URL, memoryReviewStore, NOW, preparedReview, REVIEW_ID } from '../../../services/synapseConnect/__tests__/memoryReviewStore';
import { ALI_SIGNATURE_TEXT } from '../../../services/email/aliEmailStyle';
import { StyleViolationError, type SendReplyAsAliOutcome } from '../../../services/email/sendReplyAsAli';
import type { SendFn } from '../../../services/synapseConnect/followUpSender';
import type { StoredReview } from '../../../services/synapseConnect/reviewCard';
import { createConnectAdminRouter } from '../connectRoutes';
import { createConnectReviewRouter } from '../connectReviewRoutes';

/** SC6.4: Approve and send through the real guards, with a fake sender (nothing is ever sent). Invented people only. */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const token = (claims: object) => `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const NOT_OPERATOR = token({ sub: '33333333-3333-4333-8333-333333333333', email: 'ram@colaberry.com', role: 'admin', mgmt_role: 'admin' });
const URL = `/api/admin/connect/contacts/${REVIEW_ID}/card`;
const SENT: SendReplyAsAliOutcome = { outcome: 'sent', idempotencyKey: 'k', messageId: 'm' };

function appWith(seed: StoredReview[] = [preparedReview()], outcomes: Array<SendReplyAsAliOutcome | Error> = [SENT]) {
  const mem = memoryReviewStore(seed);
  const queue = [...outcomes];
  const send = jest.fn<ReturnType<SendFn>, Parameters<SendFn>>(async () => {
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    if (next instanceof Error) throw next;
    return next;
  });
  const deps: Deps = { store: memoryStore(), now: () => NOW, code: () => 'cod222' };
  const app = express();
  app.use(express.json());
  app.use(createConnectReviewRouter(mem.store, { baseUrl: BASE_URL, now: () => NOW, send }));
  mountSynapseConnect(app, { adminRouter: createConnectAdminRouter(deps, memoryContactDeps().deps) }, true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, mem, send };
}
/** Ali's screen: the To address shown (the fixture contact's), unless a test sets another. */
const ON_SCREEN = { email: 'jordan@brightline.example' };
const send = (app: express.Express, body: object) => request(app).post(`${URL}/approve-send`).set('Authorization', ALI).send('revision' in body ? { ...ON_SCREEN, ...body } : body);

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

describe('POST .../card/approve-send', () => {
  it('401 without a session, 403 for an admin who is not the operator; nothing is sent', async () => {
    const { app, send: fake } = appWith();
    expect((await request(app).post(`${URL}/approve-send`).send({ revision: 1 })).status).toBe(401);
    expect((await request(app).post(`${URL}/approve-send`).set('Authorization', NOT_OPERATOR).send({ revision: 1 })).status).toBe(403);
    expect(fake).not.toHaveBeenCalled();
  });

  it('approves and sends the revision on screen: plain text to the contact, signed once, keyed on the contact and revision', async () => {
    const { app, mem, send: fake } = appWith();
    const r = await send(app, { revision: 1 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ outcome: 'sent', review: { approved: true, sending: false, send_error: null, contact: { status: 'sent' } } });
    expect(typeof r.body.review.sent_at).toBe('string');
    expect(mem.approvals).toEqual([{ id: REVIEW_ID, revision: 1, by: ALI_ID }]);
    expect(fake).toHaveBeenCalledTimes(1);
    const input = fake.mock.calls[0][0];
    const card = mem.rows.get(REVIEW_ID)!.card!;
    expect(input).toMatchObject({ recipient: 'jordan@brightline.example', subject: card.subject, businessEventId: `synapse-connect-followup-${REVIEW_ID}-r1`, tag: 'synapse-connect-followup' });
    expect(input.body.startsWith(card.body.trimEnd())).toBe(true);
    expect(input.body.split(ALI_SIGNATURE_TEXT)).toHaveLength(2);
    expect(input.body).toContain(r.body.review.link);
  });

  it('a second tap after it went out is 409 Sent and sends nothing more; two taps at once send once', async () => {
    const one = appWith();
    await send(one.app, { revision: 1 });
    const again = await send(one.app, { revision: 1 });
    expect(again.status).toBe(409);
    expect(again.body.error_class).toBe('Sent');
    expect(one.send).toHaveBeenCalledTimes(1);
    const two = appWith();
    const both = await Promise.all([send(two.app, { revision: 1 }), send(two.app, { revision: 1 })]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(two.send).toHaveBeenCalledTimes(1);
  });

  it('a send that fails answers send_failed with the error on the review, keeps the contact ready, and the same tap retries once', async () => {
    const { app, mem, send: fake } = appWith(undefined, [{ outcome: 'failed', idempotencyKey: 'k', errorClass: 'UpstreamUnavailable', error: 'relay 503' }, SENT]);
    const r = await send(app, { revision: 1 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ outcome: 'send_failed', review: { sent_at: null, sending: false, send_error: 'UpstreamUnavailable', approved: true, contact: { status: 'ready' } } });
    expect(mem.rows.get(REVIEW_ID)!.card!.send_claim).toBeNull();
    const retry = await send(app, { revision: 1 });
    expect(retry.body).toMatchObject({ outcome: 'sent', review: { send_error: null } });
    expect(fake).toHaveBeenCalledTimes(2);
    expect(mem.approvals).toHaveLength(1);
  });

  it.each([
    [{ outcome: 'skipped', reason: 'kill_switch_active' } as SendReplyAsAliOutcome, 'SendStopped'],
    [{ outcome: 'skipped', reason: 'mandrill_not_configured' } as SendReplyAsAliOutcome, 'NotConfigured'],
    [{ outcome: 'skipped', reason: 'dev_environment' } as SendReplyAsAliOutcome, 'NotConfigured'],
    [{ outcome: 'skipped', reason: 'in_flight', idempotencyKey: 'k' } as SendReplyAsAliOutcome, 'InFlight'],
    [{ outcome: 'skipped', reason: 'duplicate_natural_key', idempotencyKey: 'k' } as SendReplyAsAliOutcome, 'SendSkipped'],
    [new StyleViolationError([{ rule: 'em-dash', detail: 'x' }]), 'StyleViolationError'],
    [new Error('socket hang up'), 'SendFailed'],
  ])('a send that does not go out (%o) is recorded as %s and nothing is marked sent', async (outcome, errorClass) => {
    const { app, mem } = appWith(undefined, [outcome]);
    const r = await send(app, { revision: 1 });
    expect(r.body).toMatchObject({ outcome: 'send_failed', review: { send_error: errorClass, sent_at: null } });
    expect(mem.rows.get(REVIEW_ID)!.status).toBe('ready');
  });

  it('the ledger saying already_sent (a crash after the email left) marks the card sent without a second send', async () => {
    const { app, send: fake } = appWith(undefined, [{ outcome: 'skipped', reason: 'already_sent', idempotencyKey: 'k' }]);
    expect((await send(app, { revision: 1 })).body).toMatchObject({ outcome: 'sent', review: { contact: { status: 'sent' } } });
    expect(fake).toHaveBeenCalledTimes(1);
  });

  it('an edit after approval blocks the old revision (409 Stale) and the new one sends as its own event', async () => {
    const { app, send: fake, mem } = appWith();
    await request(app).post(`${URL}/approve`).set('Authorization', ALI).send({ revision: 1 });
    const b = mem.rows.get(REVIEW_ID)!.card!;
    await request(app).patch(URL).set('Authorization', ALI).send({ revision: 1, subject: b.subject, body: b.body.replace('your team.', 'your team. Let me know what you think.') });
    expect((await send(app, { revision: 1 })).body.error_class).toBe('Stale');
    expect(fake).not.toHaveBeenCalled();
    expect((await send(app, { revision: 2 })).body.outcome).toBe('sent');
    expect(fake.mock.calls[0][0].businessEventId).toBe(`synapse-connect-followup-${REVIEW_ID}-r2`);
  });

  it('an address edited after the screen loaded: approve-send and approve refuse RecipientChanged, approve nothing and send nothing', async () => {
    const r = preparedReview();
    const { app, send: fake, mem } = appWith([r]);
    mem.rows.get(r.id)!.email = 'jordan@elsewhere.example';
    expect((await send(app, { revision: 1 })).body).toMatchObject({ error_class: 'RecipientChanged' });
    expect((await request(app).post(`${URL}/approve`).set('Authorization', ALI).send({ revision: 1, ...ON_SCREEN })).body.error_class).toBe('RecipientChanged');
    expect(mem.rows.get(r.id)!.card!.approved_revision).toBeNull();
    expect(fake).not.toHaveBeenCalled();
    const fresh = await send(app, { revision: 1, email: 'Jordan@Elsewhere.example' });
    expect(fresh.body.outcome).toBe('sent');
    expect(fake).toHaveBeenCalledWith(expect.objectContaining({ recipient: 'jordan@elsewhere.example' }));
  });

  it('a body without the To address is a 400', async () => {
    const { app } = appWith([preparedReview()]);
    expect((await request(app).post(`${URL}/approve-send`).set('Authorization', ALI).send({ revision: 1 })).status).toBe(400);
    expect((await request(app).post(`${URL}/approve`).set('Authorization', ALI).send({ revision: 1 })).status).toBe(400);
  });

  it('while a send holds the card: approve-send, approve and edit are all 409 Sending, and the review says sending', async () => {
    const held = preparedReview();
    Object.assign(held.card!, { approved_revision: 1, send_claim: 'another-tap' });
    const { app, send: fake } = appWith([held]);
    expect((await send(app, { revision: 1 })).body.error_class).toBe('Sending');
    expect((await request(app).post(`${URL}/approve`).set('Authorization', ALI).send({ revision: 1, ...ON_SCREEN })).body.error_class).toBe('Sending');
    expect((await request(app).patch(URL).set('Authorization', ALI).send({ revision: 1, subject: 'Hi', body: 'Changed' })).body.error_class).toBe('Sending');
    expect((await request(app).get(URL).set('Authorization', ALI)).body.review).toMatchObject({ sending: true, sent_at: null });
    expect(fake).not.toHaveBeenCalled();
  });

  it('an interrupted send (a stale claim): the review says Interrupted, an edit waits, and Try sending again sends once', async () => {
    const held = preparedReview();
    Object.assign(held.card!, { approved_revision: 1, send_claim: 'crashed', send_claim_stale: true });
    const { app, send: fake, mem } = appWith([held]);
    expect((await request(app).get(URL).set('Authorization', ALI)).body.review).toMatchObject({ sending: false, send_error: 'Interrupted', approved: true });
    expect((await request(app).patch(URL).set('Authorization', ALI).send({ revision: 1, subject: 'Hi', body: 'Changed' })).body.error_class).toBe('Interrupted');
    const r = await send(app, { revision: 1 });
    expect(r.body).toMatchObject({ outcome: 'sent', review: { send_error: null, contact: { status: 'sent' } } });
    expect(fake).toHaveBeenCalledTimes(1);
    expect(mem.approvals).toEqual([]); // already approved at this revision; nothing re-recorded
  });

  it('a claim lost between the read and the claim is 409 Sending and sends nothing', async () => {
    const { app, mem, send: fake } = appWith();
    mem.store.claimSend = async () => false;
    const r = await send(app, { revision: 1 });
    expect(r.status).toBe(409);
    expect(r.body.error_class).toBe('Sending');
    expect(fake).not.toHaveBeenCalled();
  });

  it('refuses: no email (NoEmail), a draft with problems, a stale revision, not ready, expired, and a malformed body', async () => {
    const noEmail = preparedReview();
    noEmail.email = null;
    expect((await send(appWith([noEmail]).app, { revision: 1 })).body.error_class).toBe('NoEmail');
    const problem = preparedReview();
    problem.card!.body = problem.card!.body.replace('your team.', 'your 40 installers.');
    expect((await send(appWith([problem]).app, { revision: 1 })).body).toMatchObject({ error_class: 'DraftProblems', problems: [expect.stringMatching(/number or figure/)] });
    const { app, send: fake, mem } = appWith();
    expect((await send(app, { revision: 2 })).body.error_class).toBe('Stale');
    expect((await send(app, {})).status).toBe(400);
    expect((await send(app, { revision: 1, extra: true })).status).toBe(400);
    expect((await send(appWith([preparedReview({ status: 'preparing' })]).app, { revision: 1 })).body.error_class).toBe('NotReady');
    expect((await send(appWith([preparedReview({ expiresAt: new Date(NOW.getTime() - 1000) })]).app, { revision: 1 })).body.error_class).toBe('Expired');
    expect(fake).not.toHaveBeenCalled();
    expect(mem.approvals).toEqual([]);
  });
});
