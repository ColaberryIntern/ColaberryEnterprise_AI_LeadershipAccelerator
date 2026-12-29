import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import type { Deps } from '../../../services/synapseConnect/leadSourceService';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memoryContactDeps } from '../../../services/synapseConnect/__tests__/memoryContactDeps';
import { BASE_URL, memoryReviewStore, NOW, preparedReview, REVIEW_ID } from '../../../services/synapseConnect/__tests__/memoryReviewStore';
import type { StoredReview } from '../../../services/synapseConnect/reviewCard';
import { createConnectAdminRouter } from '../connectRoutes';
import { createConnectReviewRouter } from '../connectReviewRoutes';

/** SC6.3: the review API through the real guards. Invented people only; nothing is sent. */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const token = (claims: object) => `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const NOT_OPERATOR = token({ sub: '33333333-3333-4333-8333-333333333333', email: 'ram@colaberry.com', role: 'admin', mgmt_role: 'admin' });
const URL = `/api/admin/connect/contacts/${REVIEW_ID}/card`;

function appWith(seed: StoredReview[] = [preparedReview()]) {
  const mem = memoryReviewStore(seed);
  const deps: Deps = { store: memoryStore(), now: () => NOW, code: () => 'cod222' };
  const admin = createConnectAdminRouter(deps, memoryContactDeps().deps);
  const app = express();
  app.use(express.json());
  // The review router with the memory store first, then the real admin router (same guards), so auth is the real chain.
  app.use(createConnectReviewRouter(mem.store, { baseUrl: BASE_URL, now: () => NOW }));
  mountSynapseConnect(app, { adminRouter: admin }, true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, mem };
}
const get = (app: express.Express) => request(app).get(URL).set('Authorization', ALI);
const patch = (app: express.Express, body: object) => request(app).patch(URL).set('Authorization', ALI).send(body);
/** Ali's screen: the To address shown (the fixture contact's), unless a test sets another. */
const ON_SCREEN = { email: 'jordan@brightline.example' };
const approve = (app: express.Express, body: object) => request(app).post(`${URL}/approve`).set('Authorization', ALI).send('revision' in body ? { ...ON_SCREEN, ...body } : body);

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

describe('auth', () => {
  it.each([['get', URL], ['patch', URL], ['post', `${URL}/approve`]] as const)('%s: 401 without a session, 403 for an admin who is not the operator', async (m, u) => {
    const { app, mem } = appWith();
    expect((await request(app)[m](u).send({ revision: 1 })).status).toBe(401);
    expect((await request(app)[m](u).set('Authorization', NOT_OPERATOR).send({ revision: 1 })).status).toBe(403);
    expect(mem.approvals).toEqual([]);
  });
});

describe('GET .../card', () => {
  it('returns the review: labels, fit, includes, the recipient card, the draft and no problems', async () => {
    const { app } = appWith();
    const r = await get(app);
    expect(r.status).toBe(200);
    expect(r.body.review.statements.map((s: { label: string }) => s.label)).toEqual(['They told you', 'From the card', 'From their website', 'Assumption']);
    expect(r.body.review.card.greeting).toMatch(/Jordan/);
    expect(r.body.review.draft.body).toContain(r.body.review.link);
    expect(r.body.review).toMatchObject({ revision: 1, approved: false, problems: [], contact: { first_name: 'Jordan', email: 'jordan@brightline.example' } });
    expect(JSON.stringify(r.body.review.card)).not.toMatch(/change orders\./);
  });

  it('404 unknown or malformed id; 409 NotPrepared when there is no card yet', async () => {
    const { app } = appWith([{ ...preparedReview(), card: null }]);
    expect((await request(app).get('/api/admin/connect/contacts/c0de0000-0000-4000-8000-000000000099/card').set('Authorization', ALI)).status).toBe(404);
    expect((await request(app).get('/api/admin/connect/contacts/nope/card').set('Authorization', ALI)).status).toBe(404);
    const r = await get(app);
    expect(r.status).toBe(409);
    expect(r.body.error_class).toBe('NotPrepared');
  });
});

describe('PATCH .../card (edit, and Save for later)', () => {
  const editedBody = (b: string) => b.replace('your team.', 'your team. Let me know what you think.');

  it('saves a changed draft at the next revision; the same text again is unchanged (idempotent)', async () => {
    const { app, mem } = appWith();
    const before = (await get(app)).body.review;
    const r = await patch(app, { revision: 1, subject: before.draft.subject, body: editedBody(before.draft.body) });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ outcome: 'saved', review: { revision: 2, problems: [] } });
    expect(mem.rows.get(REVIEW_ID)!.card!.body).toContain('Let me know');
    const again = await patch(app, { revision: 2, subject: before.draft.subject, body: editedBody(before.draft.body) });
    expect(again.body).toMatchObject({ outcome: 'unchanged', review: { revision: 2 } });
  });

  it('an edit after approval clears it (the revision moves past the approved one)', async () => {
    const { app } = appWith();
    const before = (await get(app)).body.review;
    expect((await approve(app, { revision: 1 })).body.review.approved).toBe(true);
    const r = await patch(app, { revision: 1, subject: before.draft.subject, body: editedBody(before.draft.body) });
    expect(r.body.review).toMatchObject({ revision: 2, approved: false });
  });

  it('a stale screen is refused and writes nothing; a draft with problems is saved and lists them', async () => {
    const { app, mem } = appWith();
    const before = (await get(app)).body.review;
    const stale = await patch(app, { revision: 5, subject: before.draft.subject, body: editedBody(before.draft.body) });
    expect(stale.status).toBe(409);
    expect(stale.body.error_class).toBe('Stale');
    expect(mem.rows.get(REVIEW_ID)!.card!.revision).toBe(1);
    const bad = await patch(app, { revision: 1, subject: before.draft.subject, body: before.draft.body.replace('your team.', 'your 40 installers.') });
    expect(bad.status).toBe(200);
    expect(bad.body.review.problems.join(' ')).toMatch(/number or figure/);
  });

  it('400 on a malformed body (missing, empty, oversized, extra field)', async () => {
    const { app } = appWith();
    for (const body of [{}, { revision: 1, subject: '', body: 'x' }, { revision: 1, subject: 's', body: 'x'.repeat(5001) }, { revision: 1, subject: 's', body: 'b', to: 'x@y.z' }, { revision: 0, subject: 's', body: 'b' }]) {
      const r = await patch(app, body);
      expect(r.status).toBe(400);
      expect(r.body.error_class).toBe('ValidationError');
    }
  });

  it('409 NotReady while it is preparing; 409 Expired once the card lapses', async () => {
    const preparing = appWith([preparedReview({ status: 'preparing' })]);
    const b = preparing.mem.rows.get(REVIEW_ID)!.card!;
    expect((await patch(preparing.app, { revision: 1, subject: b.subject, body: `${b.body} ` })).body.error_class).toBe('NotReady');
    const lapsed = appWith([preparedReview({ expiresAt: NOW })]);
    expect((await patch(lapsed.app, { revision: 1, subject: b.subject, body: `${b.body} ` })).body.error_class).toBe('Expired');
  });
});

describe('a write lost to another screen between the read and the write', () => {
  it('an edit whose conditional write matched nothing answers 409 Stale, not saved', async () => {
    const { app, mem } = appWith();
    mem.store.saveDraft = async () => false;
    const b = mem.rows.get(REVIEW_ID)!.card!;
    const r = await patch(app, { revision: 1, subject: b.subject, body: `${b.body} More.` });
    expect(r.status).toBe(409);
    expect(r.body.error_class).toBe('Stale');
  });

  it('an approval whose conditional write matched nothing answers 409 Stale, not approved', async () => {
    const { app, mem } = appWith();
    mem.store.approve = async () => false;
    const r = await approve(app, { revision: 1 });
    expect(r.status).toBe(409);
    expect(r.body.error_class).toBe('Stale');
  });
});

describe('POST .../card/approve', () => {
  it('approves the revision on screen once; a second tap is already (idempotent)', async () => {
    const { app, mem } = appWith();
    const r = await approve(app, { revision: 1 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ outcome: 'approved', review: { approved: true } });
    expect((await approve(app, { revision: 1 })).body.outcome).toBe('already');
    expect(mem.approvals).toEqual([{ id: REVIEW_ID, revision: 1, by: ALI_ID }]);
  });

  it('refuses a draft with problems (409 DraftProblems, listed), a stale revision, a contact not ready and a 400 body', async () => {
    const withProblem = preparedReview();
    withProblem.card!.body = withProblem.card!.body.replace('your team.', 'your 40 installers.');
    const p = await approve(appWith([withProblem]).app, { revision: 1 });
    expect(p.status).toBe(409);
    expect(p.body).toMatchObject({ error_class: 'DraftProblems', problems: [expect.stringMatching(/number or figure/)] });
    const { app, mem } = appWith();
    expect((await approve(app, { revision: 2 })).body.error_class).toBe('Stale');
    expect((await approve(appWith([preparedReview({ status: 'preparing' })]).app, { revision: 1 })).body.error_class).toBe('NotReady');
    expect((await approve(app, {})).status).toBe(400);
    expect(mem.approvals).toEqual([]);
  });
});
