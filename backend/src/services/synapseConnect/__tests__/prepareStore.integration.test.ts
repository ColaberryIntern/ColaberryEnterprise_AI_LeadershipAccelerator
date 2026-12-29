/**
 * SC6.2a integration tier: sequelizePrepareStore against real Postgres. What a memory store cannot prove: that the
 * claim is atomic under real concurrency (FOR UPDATE SKIP LOCKED), that a stale claim is reclaimed by the SQL clock,
 * that a run whose claim was taken over writes nothing, and that the card upsert keeps one row per contact.
 *
 * Running it: CI's integration tier (scripts/ci/runIntegrationSuites.js) gives this suite its own database. Locally:
 *   docker run --rm -d --name pg-sc-prepare -p 55455:5432 -e POSTGRES_PASSWORD=pw postgres:16-alpine
 *   DATABASE_URL=postgres://postgres:pw@localhost:55455/postgres npx jest prepareStore.integration
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates tables and rows.
 */
import { QueryTypes } from 'sequelize';

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[prepareStore.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the claim is atomic unless it ran.');
}

const SOURCE = '0f1e0000-0000-4000-8000-0000000000a1';
const STANDING = '0f1e0000-0000-4000-8000-0000000000a2';

describeIfDb('sequelizePrepareStore against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let store: typeof import('../prepareStore').sequelizePrepareStore;
  let seq = 0;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    ({ sequelizePrepareStore: store } = await import('../prepareStore'));
    const { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } = await import('../../../db/ensureSynapseConnectSchema');
    await sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    for (const q of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) await sequelize.query(q);
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, 'builders-breakfast', 'bb01', 'the Plano Builders Breakfast', 'event', gen_random_uuid(), false, true, NOW(), NOW())`,
      { replacements: { id: SOURCE } });
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_at, updated_at)
       VALUES (:id, 'printed-card', 'pc01', 'Printed business card', 'standing', gen_random_uuid(), false, true, NOW(), NOW())`,
      { replacements: { id: STANDING } });
  });
  afterAll(async () => { await sequelize.close(); });

  async function contact(status = 'confirmed', src = SOURCE): Promise<string> {
    seq += 1;
    const id = `c0de0000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
    await sequelize.query(
      `INSERT INTO connect_contacts (id, capture_id, field_lead_source_id, capture_method, correlation_id, name, title, company, industry_id, interests, private_note, status)
       VALUES (:id, :cap, :src, 'manual', gen_random_uuid(), 'Jordan Reyes', 'Owner', 'Brightline Tile Co', 'construction', '["training"]', 'Loses money on change orders.', :status)`,
      { replacements: { id, cap: `cap-prep-${seq}`, src, status } });
    return id;
  }
  const row = async (id: string) => ((await sequelize.query('SELECT status, prepare_attempts, prepare_error, prepare_claimed_at, fit FROM connect_contacts WHERE id = :id',
    { replacements: { id }, type: QueryTypes.SELECT })) as Array<Record<string, unknown>>)[0];
  const result = (token: string, revision = 1) => ({
    fit: { role: 'CEO, owner, president', ratings: [] },
    card: { token, expires_at: new Date('2027-05-19T15:00:00Z'), revision, content_hash: 'h'.repeat(64), greeting: 'Great meeting you, Jordan.',
      met_at: 'the Plano Builders Breakfast', opportunities: [{ key: 'construction.change_order_capture' }], more_ways: [], recipient: { greeting: 'Great meeting you, Jordan.' },
      research: { statements: [] }, subject: 'Jordan, three ideas for Brightline Tile Co', body: 'Jordan,' },
  });
  const drain = async () => { while (await store.claimNext(3, 10)) { /* clear anything left by an earlier test */ } };

  it('request: confirmed starts, a second request is already preparing, unconfirmed is not ready, unknown is not found', async () => {
    const id = await contact();
    expect(await store.request(id)).toBe('started');
    expect(await store.request(id)).toBe('already');
    expect(await store.request(await contact('captured'))).toBe('not_ready');
    expect(await store.request(await contact('sent'))).toBe('not_ready');
    expect(await store.request('c0de0000-0000-4000-8000-999999999999')).toBe('not_found');
    expect(await store.state(id)).toEqual({ status: 'preparing', attempts: 0, error_class: null, claimed: false });
    await drain();
  });

  it('ten taps at once on one contact: exactly one starts it (Prepare twice runs once)', async () => {
    const id = await contact();
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => store.request(id)));
    expect(outcomes.filter((o) => o === 'started')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'already')).toHaveLength(9);
    await drain();
  });

  it('claim race: ten workers at once on two queued contacts claim each exactly once', async () => {
    await drain();
    const a = await contact(); const b = await contact();
    await store.request(a); await store.request(b);
    const claims = (await Promise.all(Array.from({ length: 10 }, () => store.claimNext(3, 10)))).filter(Boolean) as Array<{ id: string; attempt: number }>;
    expect(claims.map((c) => c.id).sort()).toEqual([a, b].sort());
    expect(claims.every((c) => c.attempt === 1)).toBe(true);
    expect(await store.claimNext(3, 10)).toBeNull();
  });

  it('a contact another worker holds locked is skipped, not waited on (SKIP LOCKED)', async () => {
    await drain();
    const a = await contact(); await store.request(a);
    const b = await contact(); await store.request(b);
    const t = await sequelize.transaction();
    try {
      // Another worker mid-claim: it holds the oldest queued row's lock.
      await sequelize.query('SELECT id FROM connect_contacts WHERE id = :a FOR UPDATE', { replacements: { a }, transaction: t });
      let timer: NodeJS.Timeout | undefined;
      const waited = new Promise<'waited'>((resolve) => { timer = setTimeout(() => resolve('waited'), 3000); });
      const claim = store.claimNext(3, 10);
      const first = await Promise.race([claim, waited]);
      clearTimeout(timer);
      expect(first).toEqual({ id: b, attempt: 1 });
    } finally {
      await t.rollback();
    }
    expect(await store.claimNext(3, 10)).toEqual({ id: a, attempt: 1 });
  });

  it('a crashed run is reclaimed after the stale window and finishes; the crashed run can no longer write', async () => {
    await drain();
    const id = await contact();
    await store.request(id);
    const first = await store.claimNext(3, 10);
    expect(first).toEqual({ id, attempt: 1 });
    expect(await store.claimNext(3, 10)).toBeNull();
    await sequelize.query("UPDATE connect_contacts SET prepare_claimed_at = NOW() - INTERVAL '11 minutes' WHERE id = :id", { replacements: { id } });
    const second = await store.claimNext(3, 10);
    expect(second).toEqual({ id, attempt: 2 });
    expect(await store.save(id, 1, result('A'.repeat(22)))).toBe(false);
    expect(await store.fail(id, 1, 'Error', 3)).toBe('lost');
    expect(await store.save(id, 2, result('A'.repeat(22)))).toBe(true);
    const r = await row(id);
    expect(r.status).toBe('ready');
    expect(r.prepare_claimed_at).toBeNull();
    expect(r.fit).toEqual({ role: 'CEO, owner, president', ratings: [] });
    const job = await store.load(id);
    expect(job?.source_name).toBe('the Plano Builders Breakfast');
    expect(job?.interests).toEqual(['training']);
    expect(job?.card).toEqual({ token: 'A'.repeat(22), expires_at: new Date('2027-05-19T15:00:00Z'), revision: 1, content_hash: 'h'.repeat(64) });
  });

  it('gives no met-at place for a standing source, so the card never says "at Printed business card"', async () => {
    const id = await contact('confirmed', STANDING);
    const job = await store.load(id);
    expect(job?.company).toBe('Brightline Tile Co');
    expect(job?.source_name).toBeNull();
  });

  it('three failures leave prepare_failed with the error class; Retry starts over and can succeed', async () => {
    await drain();
    const id = await contact();
    await store.request(id);
    for (const attempt of [1, 2]) {
      expect(await store.claimNext(3, 10)).toEqual({ id, attempt });
      expect(await store.fail(id, attempt, 'TimeoutError', 3)).toBe('retry');
    }
    expect(await store.claimNext(3, 10)).toEqual({ id, attempt: 3 });
    expect(await store.fail(id, 3, 'UpstreamUnavailable', 3)).toBe('failed');
    expect(await store.state(id)).toEqual({ status: 'prepare_failed', attempts: 3, error_class: 'UpstreamUnavailable', claimed: false });
    expect(await store.claimNext(3, 10)).toBeNull();
    expect(await store.request(id)).toBe('started');
    expect(await store.state(id)).toEqual({ status: 'preparing', attempts: 0, error_class: null, claimed: false });
    expect(await store.claimNext(3, 10)).toEqual({ id, attempt: 1 });
    expect(await store.save(id, 1, result('B'.repeat(22)))).toBe(true);
  });

  it('a failed attempt waits 2 minutes x attempts used before it is claimed again; a fresh request does not wait', async () => {
    await drain();
    const id = await contact();
    await store.request(id);
    const ago = (m: number) => sequelize.query(`UPDATE connect_contacts SET updated_at = NOW() - make_interval(mins => ${m}) WHERE id = :id`, { replacements: { id } });
    expect(await store.claimNext(3, 10, 2)).toEqual({ id, attempt: 1 });
    expect(await store.fail(id, 1, 'UpstreamUnavailable', 3)).toBe('retry');
    expect(await store.claimNext(3, 10, 2)).toBeNull();
    await ago(1); expect(await store.claimNext(3, 10, 2)).toBeNull();
    await ago(3); expect(await store.claimNext(3, 10, 2)).toEqual({ id, attempt: 2 });
    expect(await store.fail(id, 2, 'UpstreamUnavailable', 3)).toBe('retry');
    await ago(3); expect(await store.claimNext(3, 10, 2)).toBeNull();
    await ago(5); expect(await store.claimNext(3, 10, 2)).toEqual({ id, attempt: 3 });
    expect(await store.fail(id, 3, 'UpstreamUnavailable', 3)).toBe('failed');
    expect(await store.request(id)).toBe('started');
    expect(await store.claimNext(3, 10, 2)).toEqual({ id, attempt: 1 });
    expect(await store.save(id, 1, result('D'.repeat(22)))).toBe(true);
  });

  it('a third run that crashes is marked failed once its claim goes stale (StaleClaim)', async () => {
    await drain();
    const id = await contact();
    await store.request(id);
    await sequelize.query("UPDATE connect_contacts SET prepare_attempts = 3, prepare_claimed_at = NOW() - INTERVAL '11 minutes' WHERE id = :id", { replacements: { id } });
    expect(await store.claimNext(3, 10)).toBeNull();
    expect(await store.failExhausted(3, 10)).toBe(1);
    expect(await store.state(id)).toEqual({ status: 'prepare_failed', attempts: 3, error_class: 'StaleClaim', claimed: false });
    expect(await store.failExhausted(3, 10)).toBe(0);
  });

  it('re-preparing upserts the one card row: same token, new revision, still one row', async () => {
    await drain();
    const id = await contact();
    await store.request(id);
    await store.claimNext(3, 10);
    expect(await store.save(id, 1, result('C'.repeat(22)))).toBe(true);
    await store.request(id);
    await store.claimNext(3, 10);
    expect(await store.save(id, 1, result('C'.repeat(22), 2))).toBe(true);
    const cards = (await sequelize.query('SELECT token, revision, recipient, followup_subject FROM connect_cards WHERE contact_id = :id',
      { replacements: { id }, type: QueryTypes.SELECT })) as Array<Record<string, unknown>>;
    expect(cards).toEqual([{ token: 'C'.repeat(22), revision: 2, recipient: { greeting: 'Great meeting you, Jordan.' }, followup_subject: 'Jordan, three ideas for Brightline Tile Co' }]);
  });

  // A ready contact with its card at revision 1 (one Prepare run that finished).
  const readyWithCard = async (token: string): Promise<string> => {
    await drain();
    const id = await contact();
    await store.request(id);
    await store.claimNext(3, 10);
    expect(await store.save(id, 1, result(token))).toBe(true);
    return id;
  };
  const cardOf = async (id: string) => ((await sequelize.query('SELECT revision, followup_subject, send_claim FROM connect_cards WHERE contact_id = :id',
    { replacements: { id }, type: QueryTypes.SELECT })) as Array<Record<string, unknown>>)[0];
  const later = (token: string) => ({ ...result(token, 2), card: { ...result(token, 2).card, subject: 'A rewritten subject' } });

  it('while a send holds the card, Prepare is not started again and the card is not rewritten', async () => {
    const id = await readyWithCard('S'.repeat(22));
    await sequelize.query("UPDATE connect_cards SET send_claim = 'sending-now' WHERE contact_id = :id", { replacements: { id } });
    expect(await store.request(id)).toBe('not_ready');
    expect((await row(id)).status).toBe('ready');
    await sequelize.query('UPDATE connect_cards SET send_claim = NULL WHERE contact_id = :id', { replacements: { id } });
    expect(await store.request(id)).toBe('started');
    await store.claimNext(3, 10);
    // The send claims the card after this run started: the run's save is dropped and the card the send uses stays as it was.
    await sequelize.query("UPDATE connect_cards SET send_claim = 'sending-now' WHERE contact_id = :id", { replacements: { id } });
    expect(await store.save(id, 1, later('S'.repeat(22)))).toBe(false);
    expect(await cardOf(id)).toMatchObject({ revision: 1, followup_subject: 'Jordan, three ideas for Brightline Tile Co', send_claim: 'sending-now' });
  });

  it('a save and an email/name edit finishing together queue on the card row instead of deadlocking', async () => {
    const id = await readyWithCard('T'.repeat(22));
    expect(await store.request(id)).toBe('started');
    await store.claimNext(3, 10);
    const { sequelizeContactDeps } = await import('../contactStore');
    const lockWaiters = async (n: number): Promise<boolean> => {
      for (let i = 0; i < 100; i += 1) {
        const w = await sequelize.query(
          `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%connect_cards%'`,
          { type: QueryTypes.SELECT });
        if (w.length >= n) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    };
    let edit: Promise<boolean | 'withdrawn' | 'held'> | null = null;
    let save: Promise<boolean> | null = null;
    // A third session holds the card so the edit queues first and the save second (the order that deadlocked when
    // the save took the contact row before the card).
    const tx = await sequelize.transaction();
    try {
      await sequelize.query('SELECT contact_id FROM connect_cards WHERE contact_id = :id FOR UPDATE', { replacements: { id }, transaction: tx });
      edit = sequelizeContactDeps.update(id, { name: 'Jordan R. Reyes' }, { revokeApproval: true });
      expect(await lockWaiters(1)).toBe(true);
      save = store.save(id, 1, later('T'.repeat(22)));
      expect(await lockWaiters(2)).toBe(true);
      await tx.commit();
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      throw err;
    }
    expect(await edit).toBe(true);
    expect(await save).toBe(true);
    expect((await row(id)).status).toBe('ready');
    expect(await cardOf(id)).toMatchObject({ revision: 2, followup_subject: 'A rewritten subject' });
  });
});
