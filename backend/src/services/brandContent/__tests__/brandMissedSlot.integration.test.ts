/**
 * OPT-IN INTEGRATION TEST (BE4.3): the missed-slot job's writes against a real Postgres.
 *
 * The unit suite (brandMissedSlot.test.ts) runs on fakes that copy these guarantees. What only Postgres can prove:
 *  1. markMissed is one conditional UPDATE: five at once on one slot, exactly one returns true, and a final state
 *     (missed, skipped, published) is never overwritten.
 *  2. cancelJobs cancels only pending and retrying jobs; a published or claimed job is left alone.
 *  3. dueSlots returns only slots inside [now - 24h, now + 30 min] that are not final.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no DATABASE_URL it
 * SKIPS loudly. Never point it at production: it creates a brand, slots, a content item and jobs.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandMissedSlot.integration] SKIPPED: no DATABASE_URL. The conditional close needs a real Postgres.');
}

describeIfDb('Missed-slot writes (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check */
  let sequelize: any;
  let deps: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let tenantId: string;
  let brandId: string;
  const ITEM = '00000000-0000-4000-8000-0000000000bb';
  const NOW = new Date('2027-01-05T13:15:00Z'); // 30 minutes before 13:45

  const newSlot = async (key: string, at: string, state = 'drafted'): Promise<string> => (await sequelize.query(
    `INSERT INTO content_plan_slots (tenant_id, brand_id, local_date, slot_key, scheduled_for, pillar, format, state)
     VALUES (:tenantId, :brandId, :date, :key, :at, 'pov', 'text', :state) RETURNING id`,
    { replacements: { tenantId, brandId, date: at.slice(0, 10), key, at, state } },
  ))[0][0].id;
  const stateOf = async (id: string): Promise<string> => (await sequelize.query('SELECT state FROM content_plan_slots WHERE id = :id', { replacements: { id } }))[0][0].state;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensurePublishingSchema } = await import('../../../db/ensurePublishingSchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    deps = (await import('../missedSlot')).defaultMissedDeps();
    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensurePublishingSchema();
    await ensureBrandGovernanceSchema();
    expect((await ensureBrandContentSchema()).ok).toBe(true);

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('missed-it', 'Missed IT') ON CONFLICT (slug) DO NOTHING`);
    tenantId = (await sequelize.query(`SELECT id FROM tenants WHERE slug = 'missed-it'`))[0][0].id;
    brandId = (await sequelize.query(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'missed-it-brand', 'missed-it-brand', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      { replacements: { tenantId } },
    ))[0][0].id;
    await sequelize.query(`INSERT INTO content_items (id, tenant_id, title) VALUES (:id, :tenantId, 'missed fixture') ON CONFLICT (id) DO NOTHING`, { replacements: { id: ITEM, tenantId } });
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('five closes at once on one slot: exactly one wins, and a final state is never overwritten', async () => {
    const id = await newSlot('am', '2027-01-05T13:45:00Z');
    const wins = await Promise.all(Array.from({ length: 5 }, () => deps.markMissed(id, 'Not approved 30 minutes before its time.')));
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect(await stateOf(id)).toBe('missed');
    const skipped = await newSlot('pm', '2027-01-05T18:15:00Z', 'skipped');
    expect(await deps.markMissed(skipped, 'x')).toBe(false);
    expect(await stateOf(skipped)).toBe('skipped');
  });

  it('cancels only pending and retrying jobs', async () => {
    const states = ['pending', 'retrying', 'published', 'claimed'];
    for (const [i, state] of states.entries()) {
      await sequelize.query(
        `INSERT INTO publishing_jobs (id, tenant_id, content_item_id, provider, publish_at, scheduled_occurrence, content_revision, idempotency_key, state)
         VALUES (gen_random_uuid(), :tenantId, :item, 'linkedin', '2027-01-05T13:45:00Z', :occ, 1, :key, :state)`,
        { replacements: { tenantId, item: ITEM, occ: `occ-${i}`, key: `missed-it-${i}`, state } },
      );
    }
    expect(await deps.cancelJobs(ITEM)).toBe(2);
    const [rows] = await sequelize.query('SELECT state FROM publishing_jobs WHERE content_item_id = :item ORDER BY idempotency_key', { replacements: { item: ITEM } });
    expect(rows.map((r: { state: string }) => r.state)).toEqual(['cancelled', 'cancelled', 'published', 'claimed']);
    expect(await deps.cancelJobs(ITEM)).toBe(0); // a rerun changes nothing
  });

  it('dueSlots: inside [now - 24h, now + 30 min] and not final', async () => {
    const inside = await newSlot('d1', '2027-01-05T13:44:00Z');
    const tooFar = await newSlot('d2', '2027-01-05T13:46:00Z');
    const lateButLooked = await newSlot('d3', '2027-01-05T02:00:00Z');
    const tooOld = await newSlot('d4', '2027-01-04T13:00:00Z');
    const final = await newSlot('d5', '2027-01-05T13:30:00Z', 'published');
    const ids = (await deps.dueSlots(NOW)).map((s: { id: string }) => s.id);
    expect(ids).toEqual(expect.arrayContaining([inside, lateButLooked]));
    expect(ids).not.toEqual(expect.arrayContaining([tooFar]));
    expect(ids.includes(tooOld) || ids.includes(final) || ids.includes(tooFar)).toBe(false);
  });
});
