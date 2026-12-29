import express from 'express';
import request from 'supertest';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import { preparedReview } from '../../services/synapseConnect/__tests__/memoryReviewStore';
import type { PersonalCardRow, PersonalCardStore } from '../../services/synapseConnect/personalCardService';
import type { RecipientCard } from '../../services/synapseConnect/personalizedCard';
import { ALI_PUBLIC_BASE, createAliPublicRouter } from '../aliPublicRoutes';
import { NOINDEX } from '../aliBlueprintRoutes';

/**
 * SC6.5: GET /api/ali/p/:token and POST .../sharing through the real public router and mountSynapseConnect, with an
 * in-memory store. The card is the real one Prepare builds for an invented contact (memoryReviewStore's fixture). The SQL
 * store is proved in services/synapseConnect/__tests__/personalCardStore.integration.test.ts.
 */
const NOW = new Date('2027-02-18T15:00:00Z');
const TOKEN = 'P'.repeat(22); // an invented 22-character card token
const CARD: RecipientCard = preparedReview().card!.recipient;

function storeWith(rows: Record<string, PersonalCardRow>) {
  const writes: Array<{ token: string; share: boolean }> = [];
  const store: PersonalCardStore = {
    find: async (t) => (rows[t] ? structuredClone(rows[t]) : null),
    setShare: async (t, share) => { if (!rows[t]) return false; rows[t].share_engagement = share; writes.push({ token: t, share }); return true; },
  };
  return { store, writes, rows };
}
const sentRow = (over: Partial<PersonalCardRow> = {}): PersonalCardRow => ({
  recipient: structuredClone(CARD), expires_at: new Date(NOW.getTime() + 86_400_000), share_engagement: true, sent_at: new Date(NOW.getTime() - 3_600_000), ...over,
});
function appWith(rows: Record<string, PersonalCardRow> = { [TOKEN]: sentRow() }, enabled = true) {
  const s = storeWith(rows);
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ personal: { store: s.store, now: () => NOW } }) }, enabled);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, ...s };
}
const url = (t = TOKEN) => `${ALI_PUBLIC_BASE}/p/${t}`;

let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));

describe('GET /api/ali/p/:token', () => {
  it('returns the card, the switch, the expiry and one blueprint per opportunity; noindex and no-store', async () => {
    const { app } = appWith();
    const r = await request(app).get(url());
    expect(r.status).toBe(200);
    expect(r.headers['x-robots-tag']).toBe(NOINDEX);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(r.body.card).toEqual(CARD);
    expect(r.body.share).toBe(true);
    expect(r.body.blueprints.map((b: { key: string }) => b.key)).toEqual(CARD.opportunities.map((o) => o.key));
    expect(r.body.blueprints[0]).toMatchObject({ ai_roles: expect.any(Array), figures: expect.any(Object) });
  });

  it('nothing private is in the response: no note, research, fit, email, draft or the contact name beyond the first', async () => {
    const r = await request(appWith().app).get(url());
    const text = JSON.stringify(r.body);
    expect(text).not.toMatch(/change orders\.|spreadsheets|jordan@|Reyes|three ideas for|"fit"|"note"|"statements"|"email"|"rating"/i);
  });

  it.each([
    ['unknown', 'Q'.repeat(22), {}],
    ['malformed', 'not-a-token', {}],
    ['unsent (a draft Ali has not approved)', TOKEN, { sent_at: null }],
    ['lapsed', TOKEN, { expires_at: new Date(NOW.getTime() - 1) }],
  ])('%s token: 404, still noindex', async (_n, token, over) => {
    const r = await request(appWith({ [TOKEN]: sentRow(over as Partial<PersonalCardRow>) }).app).get(url(token as string));
    expect(r.status).toBe(404);
    expect(r.headers['x-robots-tag']).toBe(NOINDEX);
    expect(r.body).toEqual({ error: 'This card is no longer available.', error_class: 'NotFound' });
  });

  it('a stored payload carrying a private field is refused (500, ContractViolation logged), never served', async () => {
    const leaky = sentRow();
    (leaky.recipient as unknown as Record<string, unknown>).privateNote = 'Loses money on change orders';
    const r = await request(appWith({ [TOKEN]: leaky }).app).get(url());
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(/change orders/);
    expect(spies[2].mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/ContractViolation/);
  });

  it.each(['test', 'production'])('a field the response does not declare is refused with 500, not served (NODE_ENV=%s)', async (envName) => {
    const was = process.env.NODE_ENV;
    process.env.NODE_ENV = envName;
    try {
      const extra = sentRow();
      (extra.recipient as unknown as Record<string, unknown>).footnote = 'extra';
      const r = await request(appWith({ [TOKEN]: extra }).app).get(url());
      expect(r.status).toBe(500);
      expect(JSON.stringify(r.body)).not.toMatch(/footnote|extra/);
      expect(spies[2].mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/synapse_connect_personal_card_contract_violation/);
    } finally { process.env.NODE_ENV = was; }
  });

  it('a malformed token never reaches the store', async () => {
    const s = appWith();
    const find = jest.spyOn(s.store, 'find');
    expect((await request(s.app).get(url('not-a-token'))).status).toBe(404);
    expect((await request(s.app).post(`${url('not-a-token')}/sharing`).send({ share: false })).status).toBe(404);
    expect(find).not.toHaveBeenCalled();
  });

  it('with the Connect flag off the route does not exist', async () => {
    expect((await request(appWith(undefined, false).app).get(url())).status).toBe(404);
  });
});

describe('POST /api/ali/p/:token/sharing', () => {
  it('turns sharing off and on again; the same choice twice is the same end state', async () => {
    const { app, rows } = appWith();
    expect((await request(app).post(`${url()}/sharing`).send({ share: false })).body).toEqual({ share: false });
    expect(rows[TOKEN].share_engagement).toBe(false);
    expect((await request(app).post(`${url()}/sharing`).send({ share: false })).body).toEqual({ share: false });
    expect(rows[TOKEN].share_engagement).toBe(false);
    expect((await request(app).post(`${url()}/sharing`).send({ share: true })).body).toEqual({ share: true });
    expect((await request(app).get(url())).body.share).toBe(true);
  });

  it('a switch write that matched nothing (the card lapsed between the read and the write) is 404, not a saved choice', async () => {
    const s = appWith();
    s.store.setShare = async () => false;
    const r = await request(s.app).post(`${url()}/sharing`).send({ share: false });
    expect(r.status).toBe(404);
    expect(r.body).not.toHaveProperty('share');
  });

  it('400 for a malformed body; 404 for a gone card; noindex on both', async () => {
    const { app, writes } = appWith({ [TOKEN]: sentRow(), ['L'.repeat(22)]: sentRow({ expires_at: new Date(NOW.getTime() - 1) }) });
    for (const body of [{}, { share: 'no' }, { share: true, extra: 1 }]) {
      const r = await request(app).post(`${url()}/sharing`).send(body);
      expect(r.status).toBe(400);
      expect(r.headers['x-robots-tag']).toBe(NOINDEX);
    }
    expect((await request(app).post(`${url('L'.repeat(22))}/sharing`).send({ share: false })).status).toBe(404);
    expect((await request(app).post(`${url('bad')}/sharing`).send({ share: false })).status).toBe(404);
    expect(writes).toEqual([]);
  });
});
