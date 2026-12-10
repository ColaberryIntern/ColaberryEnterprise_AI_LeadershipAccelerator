/**
 * Stop guard R2 against a REAL Postgres (CI integration tier): the queue hold after a stop, the
 * per-row hold, the duplicate guards' predicate, the batch hand-back, and one campaign's restore
 * (trace-r2 section 3: "Hold after OFF", "Idempotent hold", "Paused-campaign guard", "No attempt
 * used anywhere", "14-day cutoff", "Held row already sent", "Forced re-enrollment while held",
 * "Restore idempotent"). The restore DECISIONS (changed by a person, activation gate, resume) are
 * covered with mocks in services/__tests__/killSwitchRestore.test.ts.
 *
 *   DATABASE_URL=postgres://.../test_ks_hold npx jest -c jest.config.ts killSwitchQueueHold.integration
 *
 * Without DATABASE_URL it SKIPS, loudly. It creates and drops tables, so it refuses any database
 * whose name does not start with "test_" or that already has one of its tables. Never production.
 */
import { QueryTypes } from 'sequelize';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[killSwitchQueueHold.integration] SKIPPED: no DATABASE_URL. Not evidence of anything unless it ran.');
}
jest.setTimeout(120_000);

const TABLES = ['scheduled_emails', 'event_ledger', 'leads', 'follow_up_sequences', 'campaigns', 'communication_logs'];
const CA = '11111111-1111-4111-8111-111111111111';
const CB = '22222222-2222-4222-8222-222222222222';
const SEQ = '33333333-3333-4333-8333-333333333333';
const AID = '44444444-4444-4444-8444-444444444444';
const DAY = 86_400_000;

describeIfDb('the campaign queue under the kill switch, against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let H: typeof import('../killSwitchQueueHold');
  let R: typeof import('../killSwitchRestoreRows');
  let held: typeof import('../killSwitchHeld');
  let cancel: typeof import('../cancelScheduledMessage');
  let ScheduledEmail: { count: (o: unknown) => Promise<number> };

  const rows = async <T extends object = Record<string, unknown>>(sql: string, replacements: Record<string, unknown> = {}) =>
    sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, logging: false });
  const first = <T>(xs: T[]): T => {
    const x = xs[0];
    if (x === undefined) throw new Error('expected a row');
    return x;
  };
  const statusOf = async (id: string) => first(await rows<{ status: string; attempts_made: number; metadata: Record<string, unknown>; scheduled_for: Date }>(
    'SELECT status, attempts_made, metadata, scheduled_for FROM scheduled_emails WHERE id = :id', { id }));

  async function seed(o: {
    status?: string; campaignId?: string | null; at: Date; lead?: number; seq?: string | null; step?: number;
    channel?: string; subject?: string; metadata?: Record<string, unknown>; processorId?: string | null; createdAt?: Date;
  }): Promise<string> {
    const r = first(await rows<{ id: string }>(
      `INSERT INTO scheduled_emails (id, lead_id, sequence_id, campaign_id, step_index, channel, subject, body, to_email,
         max_attempts, attempts_made, scheduled_for, status, processor_id, metadata, created_at)
       VALUES (gen_random_uuid(), :lead, :seq, :camp, :step, :channel, :subject, 'b', 'lead@example.test',
         1, 0, :at, :status, :pid, CAST(:meta AS jsonb), :createdAt) RETURNING id`,
      {
        lead: o.lead ?? 1, seq: o.seq ?? null, camp: o.campaignId ?? null, step: o.step ?? 0, channel: o.channel ?? 'email',
        subject: o.subject ?? 's', at: o.at, status: o.status ?? 'pending', pid: o.processorId ?? null,
        meta: JSON.stringify(o.metadata ?? {}), createdAt: o.createdAt ?? new Date(Date.now() - 30 * DAY),
      },
    ));
    return r.id;
  }
  const snapshot = (aid: string, campaigns: string[]) => H.insertKillSwitchLedger('kill_switch_campaign_snapshot', 'system', aid,
    { activation_id: aid, kind: 'activation', campaigns: campaigns.map((id) => ({ id, updated_at: new Date().toISOString() })) });
  const ago = (days: number) => new Date(Date.now() - days * DAY);

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { db } = first(await rows<{ db: string }>('SELECT current_database() AS db'));
    if (!/^test_/.test(String(db))) throw new Error('Refusing to run: the database name must start with "test_".');
    const found = await rows(`SELECT t.table_name AS found FROM information_schema.tables t WHERE t.table_name IN (:tables)`, { tables: TABLES });
    if (found.length) throw new Error('Refusing to run: this database already has tables this test would drop. Use an empty one.');
    // scheduled_emails carries FKs to these three; stubs first (claimLease.integration pattern).
    await sequelize.query('CREATE TABLE leads (id SERIAL PRIMARY KEY)');
    await sequelize.query('CREATE TABLE follow_up_sequences (id UUID PRIMARY KEY)');
    await sequelize.query('CREATE TABLE campaigns (id UUID PRIMARY KEY)');
    await sequelize.query('CREATE TABLE communication_logs (lead_id INT, campaign_id UUID, direction TEXT, subject TEXT, created_at TIMESTAMPTZ)');
    await sequelize.query('INSERT INTO leads (id) VALUES (1), (2), (3)');
    await sequelize.query(`INSERT INTO follow_up_sequences (id) VALUES ('${SEQ}')`);
    await sequelize.query(`INSERT INTO campaigns (id) VALUES ('${CA}'), ('${CB}')`);
    const models = await import('../../../models');
    ScheduledEmail = models.ScheduledEmail as never;
    await (models.ScheduledEmail as unknown as { sync: () => Promise<void> }).sync();
    await (await import('../../../models/EventLedger')).default.sync();
    H = await import('../killSwitchQueueHold');
    R = await import('../killSwitchRestoreRows');
    held = await import('../killSwitchHeld');
    cancel = await import('../cancelScheduledMessage');
  });
  beforeEach(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await sequelize.query('DELETE FROM scheduled_emails; DELETE FROM event_ledger; DELETE FROM communication_logs');
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    for (const t of TABLES) await sequelize.query(`DROP TABLE IF EXISTS ${t} CASCADE`);
    await sequelize.close();
  });

  it('hold after OFF: due rows of every campaign (and none), plus future rows of snapshot campaigns; nothing else', async () => {
    const dueA = await seed({ campaignId: CA, at: ago(1) });
    const dueB = await seed({ campaignId: CB, at: ago(1) });
    const dueNone = await seed({ campaignId: null, at: ago(1) });
    const futureA = await seed({ campaignId: CA, at: new Date(Date.now() + DAY) });
    const futureB = await seed({ campaignId: CB, at: new Date(Date.now() + DAY) });
    const personPaused = await seed({ campaignId: CB, at: ago(1), status: 'paused', metadata: { blocked_reason: 'campaign_paused' } });
    await snapshot(AID, [CA]);
    expect(await H.holdQueueAfterStop()).toBe(4);
    for (const id of [dueA, dueB, dueNone, futureA]) {
      const r = await statusOf(id);
      expect([r.status, r.metadata.blocked_reason, r.metadata.kill_switch_activation_id, r.attempts_made]).toEqual(['paused', 'kill_switch', AID, 0]);
      expect(new Date(String(r.metadata.held_scheduled_for)).getTime()).toBe(new Date(r.scheduled_for).getTime());
    }
    expect((await statusOf(futureB)).status).toBe('pending');
    expect((await statusOf(personPaused)).metadata.blocked_reason).toBe('campaign_paused');
  });

  it('idempotent, also when two instances run at once: one marker, the same held set', async () => {
    for (let i = 0; i < 5; i++) await seed({ campaignId: CA, at: ago(1) });
    await snapshot(AID, [CA]);
    const [a, b] = await Promise.all([H.holdQueueAfterStop(), H.holdQueueAfterStop()]);
    expect(a + b).toBe(5);
    expect(await H.holdQueueAfterStop()).toBe(0);
    expect(await rows("SELECT 1 FROM event_ledger WHERE event_type = 'kill_switch_queue_held'")).toHaveLength(1);
  });

  it('paused-campaign guard: a claimed row is held with no attempt; a pending row is not touched by it', async () => {
    const claimed = await seed({ campaignId: CA, at: ago(0), status: 'processing', processorId: 'p1' });
    const pending = await seed({ campaignId: CA, at: ago(0) });
    expect(await H.holdClaimedRow(claimed, AID)).toBe(true);
    expect(await H.holdClaimedRow(pending, AID)).toBe(false);
    const r = await statusOf(claimed);
    expect([r.status, r.metadata.blocked_reason, r.attempts_made]).toEqual(['paused', 'kill_switch', 0]);
    await snapshot(AID, [CA]);
    expect([...(await H.loadHeldCampaigns()).entries()]).toEqual([[CA, AID]]);
    await H.insertKillSwitchLedger('kill_switch_campaign_restored', 'campaign', CA, { activation_id: AID });
    expect((await H.loadHeldCampaigns()).size).toBe(0);
  });

  it('turned on partway: only this processor\'s claimed rows go back to pending, attempts and times unchanged', async () => {
    const at = ago(0.5);
    const mine = await seed({ campaignId: CA, at, status: 'processing', processorId: 'p1' });
    const theirs = await seed({ campaignId: CA, at, status: 'processing', processorId: 'p2' });
    expect(await H.releaseBatchForStop('p1', 'on')).toBe(1);
    const r = await statusOf(mine);
    expect([r.status, r.attempts_made, new Date(r.scheduled_for).getTime()]).toEqual(['pending', 0, at.getTime()]);
    expect((await statusOf(theirs)).status).toBe('processing');
  });

  it('duplicate guards count a held row as queued; a deliberate re-enrollment cancels it (and not a person\'s pause)', async () => {
    const h = await seed({ campaignId: CA, seq: SEQ, at: ago(1), status: 'paused', metadata: { blocked_reason: 'kill_switch' } });
    const p = await seed({ campaignId: CA, seq: SEQ, lead: 2, at: ago(1), status: 'paused', metadata: { blocked_reason: 'campaign_paused' } });
    expect(await ScheduledEmail.count({ where: { lead_id: 1, campaign_id: CA, ...held.QUEUED_OR_HELD_WHERE } })).toBe(1);
    expect(await ScheduledEmail.count({ where: { lead_id: 2, campaign_id: CA, ...held.QUEUED_OR_HELD_WHERE } })).toBe(0);
    for (const lead of [1, 2]) {
      await cancel.cancelScheduledMessagesWhere({ lead_id: lead, sequence_id: SEQ, ...held.HELD_ROW_WHERE }, 'sequence_reenrolled', { statuses: ['paused'] });
    }
    expect(await statusOf(h)).toMatchObject({ status: 'cancelled', metadata: expect.objectContaining({ blocked_reason: 'sequence_reenrolled' }) });
    expect((await statusOf(p)).status).toBe('paused');
  });

  it('restore of one campaign: already sent -> sent, replaced -> cancelled, too old -> expired, late reminder -> dropped, the rest paced; then idempotent', async () => {
    const heldMeta = (days: number, extra: Record<string, unknown> = {}) => ({ blocked_reason: 'kill_switch', kill_switch_activation_id: AID, held_scheduled_for: ago(days).toISOString(), ...extra });
    const sent = await seed({ campaignId: CA, lead: 1, subject: 'went out', at: ago(1), status: 'paused', metadata: heldMeta(1) });
    await sequelize.query(`INSERT INTO communication_logs VALUES (1, '${CA}', 'outbound', 'went out', NOW())`);
    const replaced = await seed({ campaignId: CA, lead: 2, seq: SEQ, step: 1, at: ago(1), status: 'paused', metadata: heldMeta(1) });
    await seed({ campaignId: CA, lead: 2, seq: SEQ, step: 1, at: ago(0), status: 'pending', createdAt: new Date() });
    const old = await seed({ campaignId: CA, lead: 3, at: ago(20), status: 'paused', metadata: heldMeta(20) });
    const late = await seed({ campaignId: CA, lead: 3, at: ago(2), status: 'paused', metadata: heldMeta(2, { event_countdown: true, event_starts_at: ago(1).toISOString() }) });
    const ok1 = await seed({ campaignId: CA, lead: 3, step: 2, at: ago(2), status: 'paused', metadata: heldMeta(2) });
    const ok2 = await seed({ campaignId: CA, lead: 3, step: 3, at: ago(1), status: 'paused', metadata: heldMeta(1) });
    const other = await seed({ campaignId: CB, at: ago(1), status: 'paused', metadata: heldMeta(1) });

    const now = new Date();
    const r = await R.restoreHeldRows({ activationId: AID, campaignId: CA, perHour: 30, maxAgeDays: 14, now, restoredBy: 'ops@example.test' });
    expect(r).toEqual({ already_restored: false, held: 6, already_sent: 1, superseded: 1, expired: 1, dropped_late_event: 1, released: 2 });
    expect((await statusOf(sent)).status).toBe('sent');
    expect((await statusOf(replaced)).metadata.blocked_reason).toBe('sequence_reenrolled');
    expect((await statusOf(old)).metadata.blocked_reason).toBe('auto_expired_stale');
    expect((await statusOf(late)).metadata.blocked_reason).toBe('event_already_started');
    const [a, b] = [await statusOf(ok1), await statusOf(ok2)];
    expect([a.status, b.status, a.attempts_made, b.attempts_made]).toEqual(['pending', 'pending', 0, 0]);
    expect(new Date(b.scheduled_for).getTime() - new Date(a.scheduled_for).getTime()).toBe(120_000);
    const original = new Date(String(a.metadata.original_scheduled_for)).getTime();
    expect(Math.abs(original - ago(2).getTime())).toBeLessThan(60_000); // the time it was due before the stop
    expect(new Date(a.scheduled_for).getTime()).toBeGreaterThanOrEqual(now.getTime() - 1_000); // the slot, never in the past
    expect(a.metadata.blocked_reason).toBeUndefined();
    expect((await statusOf(other)).status).toBe('paused');
    expect(await rows("SELECT status FROM scheduled_emails WHERE status = 'failed'")).toEqual([]);

    const again = await R.restoreHeldRows({ activationId: AID, campaignId: CA, perHour: 30, maxAgeDays: 14, now: new Date(), restoredBy: 'ops@example.test' });
    expect(again.already_restored).toBe(true);
    expect(await rows("SELECT 1 FROM event_ledger WHERE event_type = 'kill_switch_campaign_restored'")).toHaveLength(1);
  });

  it('after a restore, the stale expiry measures from original_scheduled_for (a moved slot cannot extend the 14 days)', async () => {
    const id = await seed({ campaignId: CA, at: new Date(), metadata: { original_scheduled_for: ago(20).toISOString() } });
    const cutoff = ago(14);
    // The predicate schedulerService.ts uses in its stale-expiry UPDATE.
    const hit = await rows(`SELECT id FROM scheduled_emails WHERE status = 'pending'
      AND COALESCE((metadata->>'original_scheduled_for')::timestamptz, scheduled_for) < :cutoff`, { cutoff });
    expect(hit.map((x) => x.id)).toEqual([id]);
  });
});
