/**
 * FJ1 against real Postgres: the schema ensure (twice, and racing), and the SQL store's guarantees that the in-memory
 * store only imitates: a concurrent double submit of one card leaves ONE drop, the unique index refuses a second counted
 * drop even without the lock, two cards posted 10 m apart at the same moment cannot both pass the 150 m rule, the area
 * write-back touches only `area`, and paid is set once. Coordinates are made up.
 *
 * Running it: a fresh database per run (never production; it creates tables):
 *   DATABASE_URL=postgres://postgres@127.0.0.1:<port>/<fresh db> npx jest flyerJobStore.integration
 * With no DATABASE_URL the database part SKIPS and says so.
 */
import { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } from '../../../db/ensureSynapseConnectSchema';
import { FLYER_REQUIRED_INDEXES } from '../../../db/ensureFlyerJobSchema';

jest.setTimeout(120_000);
const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[flyerJobStore.integration] database part SKIPPED: no DATABASE_URL. It is NOT evidence of the drop guarantees unless it ran.');
}
it('the suite file loads without a database', () => { expect(FLYER_REQUIRED_INDEXES.length).toBe(4); });

describeIfDb('flyer jobs against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let ensure: typeof import('../../../db/ensureFlyerJobSchema').ensureFlyerJobSchema;
  let store: typeof import('../flyerJobStore').sequelizeFlyerStore;
  let svc: typeof import('../flyerJobService');
  const PICKUP = { name: null, store: 'Test print shop', address: null, order_ref: null, notes: null };
  const HERE = { kind: 'placed' as const, lat: 32.9, lng: -96.8, accuracy_m: 6, place_type: 'library', photo_ref: `flyer/${'c'.repeat(32)}.jpg` };
  let spies: jest.SpyInstance[] = [];

  const q = async <T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> =>
    ((await sequelize.query(sql, { replacements })) as [T[], unknown])[0];
  const snapshot = async () => ({
    columns: await q(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name LIKE 'flyer_%' ORDER BY table_name, column_name`),
    indexes: await q(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename LIKE 'flyer_%' ORDER BY indexname`),
  });
  async function source(n: number): Promise<string> {
    const [row] = await q<{ id: string }>(
      `INSERT INTO field_lead_sources (slug, code, name, kind, city, area) VALUES (:slug, :code, :name, 'walk', 'Test City', 'Original area') RETURNING id`,
      { slug: `flyer-it-${n}-${Date.now()}`, code: `it${n}${Math.random().toString(36).slice(2, 8)}`, name: `Flyer IT ${n}` });
    return row.id;
  }
  async function job(cards: number) {
    const ids = [];
    for (let i = 0; i < cards; i += 1) ids.push(await source(i));
    const token = `${'T'.repeat(30)}${Math.random().toString(36).slice(2, 15).padEnd(13, 'x')}`;
    const out = await svc.createFlyerJob({ name: 'IT job', source_ids: ids, pickup: PICKUP }, null, { store, mintToken: () => token, baseUrl: 'https://example.test' });
    return { job: out.job, cards: await store.cards(out.job.id), ids };
  }

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    ({ ensureFlyerJobSchema: ensure } = await import('../../../db/ensureFlyerJobSchema'));
    ({ sequelizeFlyerStore: store } = await import('../flyerJobStore'));
    svc = await import('../flyerJobService');
    await sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    for (const sql of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) await sequelize.query(sql);
  });
  beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined)); });
  afterEach(() => { spies.forEach((s) => s.mockRestore()); });
  afterAll(async () => { await sequelize?.close(); });

  it('planned stops: written with the job, replaced in card order, all or nothing, and closed once paid', async () => {
    await ensure();
    const stop = (n: number) => ({ name: `Stop ${n}`, address: `${n} Sample St` });
    const ids = [await source(1), await source(2), await source(3)];
    const out = await svc.createFlyerJob({ name: 'IT stops', source_ids: ids, pickup: PICKUP, stops: [stop(1), stop(2)] }, null, { store, baseUrl: 'https://example.test' });
    const plan = async () => (await store.cards(out.job.id)).map((c) => c.stop);
    expect(await plan()).toEqual([stop(1), stop(2), null]);
    expect(await store.setStops(out.job.id, [1, 2, 3, 4].map(stop))).toBe('too_many');
    expect(await plan()).toEqual([stop(1), stop(2), null]);
    expect(await store.setStops(out.job.id, [stop(9)])).toBe('saved');
    expect(await plan()).toEqual([stop(9), null, null]);
    // Two saves at once: one whole list wins, never a mix of both.
    await Promise.all([store.setStops(out.job.id, [1, 2, 3].map(stop)), store.setStops(out.job.id, [4, 5, 6].map(stop))]);
    expect([[1, 2, 3].map(stop), [4, 5, 6].map(stop)]).toContainEqual(await plan());
    // A failure half way (address over the column limit) leaves the old plan.
    const before = await plan();
    await expect(store.setStops(out.job.id, [stop(7), { name: 'x', address: 'y'.repeat(301) }])).rejects.toThrow();
    expect(await plan()).toEqual(before);
    await store.markPaid(out.job.id);
    expect(await store.setStops(out.job.id, [])).toBe('paid');
    expect(await store.setStops('0f1e0000-0000-4000-8000-00000000ffff', [])).toBe('no_job');
  });

  it('the ensure creates the three tables and every unique index; a second run and two racing runs change nothing', async () => {
    expect(await ensure()).toEqual({ ok: true, missing: [], missingIndexes: [] });
    const before = await snapshot();
    expect((before.indexes as Array<{ indexname: string }>).map((i) => i.indexname)).toEqual(expect.arrayContaining([...FLYER_REQUIRED_INDEXES]));
    expect((await ensure()).ok).toBe(true);
    const [a, b] = await Promise.all([ensure(), ensure()]);
    expect(a.ok && b.ok).toBe(true);
    expect(await snapshot()).toEqual(before);
  });

  it('a round-1 job of 30 cards is created in one transaction, in order, with one card per source', async () => {
    const { job: j, cards, ids } = await job(30);
    expect(cards.map((c) => c.source_id)).toEqual(ids);
    expect((await store.listJobs(500)).find((x) => x.id === j.id)).toMatchObject({ total: 30, verified: 0, skipped: 0 });
  });

  it('stores only the token hash, never the token', async () => {
    const { job: j } = await job(1);
    const [row] = await q<{ token_hash: string }>(`SELECT token_hash FROM flyer_jobs WHERE id = :id`, { id: j.id });
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('five concurrent saves of one card leave ONE drop; every caller gets that drop', async () => {
    const { job: j, cards } = await job(2);
    const results = await Promise.all(Array.from({ length: 5 }, () => svc.recordFlyerDrop(j, cards[0].card_id, HERE, 'cid', { store })));
    const ids = new Set(results.map((r) => (r.kind === 'recorded' ? r.drop.id : 'x')));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.kind === 'recorded' && r.created)).toHaveLength(1);
    expect(await q(`SELECT id FROM flyer_drops WHERE card_id = :c`, { c: cards[0].card_id })).toHaveLength(1);
  });

  it('the unique index refuses a second counted drop for a card even when two writers skip the lock', async () => {
    const { job: j, cards } = await job(1);
    const insert = (outcome: string) => sequelize.query(
      `INSERT INTO flyer_drops (job_id, card_id, field_lead_source_id, outcome) VALUES (:j, :c, :s, :o)`,
      { replacements: { j: j.id, c: cards[0].card_id, s: cards[0].source_id, o: outcome } });
    const settled = await Promise.allSettled([insert('verified'), insert('skipped')]);
    expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
    expect(String((settled.find((s) => s.status === 'rejected') as PromiseRejectedResult).reason?.name)).toBe('SequelizeUniqueConstraintError');
    // Rejected drops do not count, so any number of them may sit beside the counted one.
    await insert('rejected');
    await insert('rejected');
    expect(await q(`SELECT id FROM flyer_drops WHERE card_id = :c`, { c: cards[0].card_id })).toHaveLength(3);
  });

  it('two cards posted 10 m apart at the same moment: exactly one is verified, the other is too_close', async () => {
    const { job: j, cards } = await job(2);
    const near = { ...HERE, lat: HERE.lat + 10 / 111_195 };
    const [a, b] = await Promise.all([
      svc.recordFlyerDrop(j, cards[0].card_id, HERE, 'cid', { store }),
      svc.recordFlyerDrop(j, cards[1].card_id, near, 'cid', { store }),
    ]);
    const outcomes = [a, b].map((r) => (r.kind === 'recorded' ? r.drop.outcome : r.kind)).sort();
    expect(outcomes).toEqual(['rejected', 'verified']);
    expect([a, b].map((r) => (r.kind === 'recorded' ? r.drop.reject_reason : null)).filter(Boolean)).toEqual(['too_close']);
  });

  it('a verified drop writes only the source area; rejected and skipped drops write nothing; complete, then paid once', async () => {
    const { job: j, cards, ids } = await job(2);
    const before = await q<Record<string, unknown>>(`SELECT * FROM field_lead_sources WHERE id = :id`, { id: ids[0] });
    await svc.recordFlyerDrop(j, cards[0].card_id, { ...HERE, lat: 29.7 }, 'cid', { store });
    expect((await q<{ area: string }>(`SELECT area FROM field_lead_sources WHERE id = :id`, { id: ids[0] }))[0].area).toBe('Original area');
    await svc.recordFlyerDrop(j, cards[0].card_id, { ...HERE, place_type: 'coffee_shop', lat: 32.912345, lng: -96.765432 }, 'cid', { store });
    const after = await q<Record<string, unknown>>(`SELECT * FROM field_lead_sources WHERE id = :id`, { id: ids[0] });
    expect(after[0].area).toBe('coffee shop @ 32.91235,-96.76543');
    const { area: _a1, updated_at: _u1, ...restBefore } = before[0];
    const { area: _a2, updated_at: _u2, ...restAfter } = after[0];
    expect(restAfter).toEqual(restBefore);
    expect((await store.getJob(j.id))?.status).toBe('open');
    await svc.recordFlyerDrop(j, cards[1].card_id, { kind: 'skipped', reason: 'Refused' }, 'cid', { store });
    expect((await q<{ area: string }>(`SELECT area FROM field_lead_sources WHERE id = :id`, { id: ids[1] }))[0].area).toBe('Original area');
    expect((await store.getJob(j.id))?.status).toBe('complete');
    const paid = await store.markPaid(j.id);
    expect(paid?.status).toBe('paid');
    expect((await store.markPaid(j.id))?.paid_at).toBe(paid?.paid_at);
    const fresh = await job(1);
    await store.markPaid(fresh.job.id);
    expect((await svc.recordFlyerDrop(fresh.job, fresh.cards[0].card_id, HERE, 'cid', { store })).kind).toBe('paid');
  });

  it('photo candidates are drops with a photo on paid jobs; marking one purged clears its reference', async () => {
    const { job: j, cards } = await job(1);
    const r = await svc.recordFlyerDrop(j, cards[0].card_id, { ...HERE, lat: 33.2 }, 'cid', { store });
    const dropId = r.kind === 'recorded' ? r.drop.id : '';
    expect((await store.photoCandidates()).map((c) => c.drop_id)).not.toContain(dropId);
    await store.markPaid(j.id);
    expect((await store.photoCandidates()).find((c) => c.drop_id === dropId)).toMatchObject({ photo_ref: HERE.photo_ref, paid_at: expect.any(String) });
    await store.markPhotoPurged(dropId);
    await store.markPhotoPurged(dropId);
    expect((await store.photoCandidates()).map((c) => c.drop_id)).not.toContain(dropId);
    expect(await store.findDrop(j.id, dropId)).toMatchObject({ photo_ref: null, lat: null, lng: null, accuracy_m: null });
  });

  it('FJ2: purging clears the pickup name; a new link replaces the old one, and never on a paid job', async () => {
    const { job: j, cards } = await job(1);
    await store.updatePickup(j.id, { ...PICKUP, name: 'Sample Person' });
    const r = await svc.recordFlyerDrop(j, cards[0].card_id, { ...HERE, lat: 33.3 }, 'cid', { store });
    const [old] = await q<{ token_hash: string }>(`SELECT token_hash FROM flyer_jobs WHERE id = :id`, { id: j.id });
    const link = await svc.newJobLink(j.id, { store, baseUrl: 'https://example.test' });
    expect(await store.findJobByTokenHash(old.token_hash)).toBeNull();
    expect((await svc.jobForToken(link!.link.split('/').pop(), { store }))?.id).toBe(j.id);
    await store.markPaid(j.id);
    expect(await svc.newJobLink(j.id, { store, baseUrl: 'https://example.test' })).toBeNull();
    await store.markPhotoPurged(r.kind === 'recorded' ? r.drop.id : '');
    expect((await store.getJob(j.id))?.pickup.name).toBeNull();
  });

  it('FJ2: one click twice at the same moment makes ONE job and one source per board, with real walk sources', async () => {
    const { createOneClickJob } = await import('../flyerOneClick');
    const { randomUUID } = await import('crypto');
    const input = { request_id: randomUUID(), town: 'Plano', mix: [{ place_type: 'auto_parts' as const, count: 2 }, { place_type: 'library' as const, count: 1 }], stops: [], budget_cents: 7500, pickup_name: 'Sample Person' };
    const deps = { store, baseUrl: 'https://example.test' };
    const [a, b] = await Promise.all([createOneClickJob(input, null, deps), createOneClickJob(input, null, deps)]);
    expect(a.job.id).toBe(b.job.id);
    expect([a, b].filter((x) => 'link' in x)).toHaveLength(1);
    expect(a.job).toMatchObject({ area: 'Plano', budget_cents: 7500, pickup: { name: 'Sample Person' } });
    const tag = `J${input.request_id.slice(0, 6).toUpperCase()}`;
    const rows = await q<{ created_by: string | null; ends_on: string | null }>(`SELECT created_by, ends_on FROM field_lead_sources WHERE name LIKE :n`, { n: `Flyer ${tag}-%` });
    expect(rows).toEqual([1, 2, 3].map(() => ({ created_by: null, ends_on: null })));
    expect(await createOneClickJob(input, null, deps)).toEqual({ job: expect.objectContaining({ id: a.job.id }), existing: true });
  });
});
