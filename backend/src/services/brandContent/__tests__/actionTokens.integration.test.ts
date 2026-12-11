/**
 * OPT-IN INTEGRATION TEST (BE4.1): the email action token store against a real Postgres.
 *
 * The unit suite (routes/__tests__/contentActionTokens.test.ts) runs on an in-memory store that copies these
 * guarantees. What only Postgres can prove:
 *  1. claim() is one conditional UPDATE: five claims fired at once on one token, exactly one returns true.
 *  2. claim() refuses an expired token, and a used one.
 *  3. release() reopens a claim with no outcome, and never one that has an outcome.
 *  4. the token hash is unique: a second row with the same hash is refused by the database.
 *  5. findByHash returns the row with Date fields, and the raw token is nowhere in the table.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no DATABASE_URL it
 * SKIPS loudly. Never point it at production: it creates a brand, a slot and token rows.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[actionTokens.integration] SKIPPED: no DATABASE_URL. The single-use claim needs a real Postgres.');
}

describeIfDb('Email action token store (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check */
  let sequelize: any;
  let store: any;
  let mint: any;
  let hash: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let brandId: string;
  let slotId: string;
  const ITEM = '00000000-0000-4000-8000-0000000000aa';
  const NOW = new Date('2027-01-04T12:00:00Z');
  const actor = { adminId: null, email: 'approver@example.com' };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    ({ sequelizeTokenStore: store } = await import('../actionTokenStore'));
    ({ mintActionToken: mint, hashToken: hash } = await import('../actionTokens'));
    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureBrandGovernanceSchema();
    const res = await ensureBrandContentSchema();
    expect(res.ok).toBe(true);

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('tokens-it', 'Tokens IT') ON CONFLICT (slug) DO NOTHING`);
    const tenantId = (await sequelize.query(`SELECT id FROM tenants WHERE slug = 'tokens-it'`))[0][0].id;
    brandId = (await sequelize.query(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'tokens-it-brand', 'tokens-it-brand', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      { replacements: { tenantId } },
    ))[0][0].id;
    slotId = (await sequelize.query(
      `INSERT INTO content_plan_slots (tenant_id, brand_id, local_date, slot_key, scheduled_for, pillar, format, state)
       VALUES (:tenantId, :brandId, '2027-01-05', 'am', '2027-01-05T13:45:00Z', 'pov', 'text', 'drafted') RETURNING id`,
      { replacements: { tenantId, brandId } },
    ))[0][0].id;
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  const mintOne = (notAfter?: Date) => mint({ brandId, slotId, itemId: ITEM, revision: 2, action: 'approve', actor, notAfter }, store, NOW);

  it('five concurrent claims on one token: exactly one wins', async () => {
    const raw = await mintOne();
    const row = await store.findByHash(hash(raw));
    const wins = await Promise.all(Array.from({ length: 5 }, () => store.claim(row.id, NOW)));
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect((await store.findByHash(hash(raw))).used_at).toEqual(NOW);
  });

  it('an expired token cannot be claimed; a used one cannot be claimed again', async () => {
    const raw = await mintOne(new Date(NOW.getTime() + 60_000));
    const row = await store.findByHash(hash(raw));
    expect(await store.claim(row.id, new Date(NOW.getTime() + 60_000))).toBe(false);
    expect(await store.claim(row.id, NOW)).toBe(true);
    expect(await store.claim(row.id, NOW)).toBe(false);
  });

  it('release reopens a failed claim, never a finished one', async () => {
    const raw = await mintOne();
    const row = await store.findByHash(hash(raw));
    expect(await store.claim(row.id, NOW)).toBe(true);
    await store.release(row.id);
    expect((await store.findByHash(hash(raw))).used_at).toBeNull();
    expect(await store.claim(row.id, NOW)).toBe(true);
    await store.finish(row.id, 'approved');
    await store.release(row.id);
    expect((await store.findByHash(hash(raw)))).toMatchObject({ outcome: 'approved', used_at: NOW });
  });

  it('the hash is unique, and the raw token is stored nowhere', async () => {
    const raw = await mintOne();
    await expect(store.insert({
      brand_id: brandId, slot_id: slotId, content_item_id: ITEM, revision: 2, action: 'approve', token_hash: hash(raw),
      actor_admin_id: null, actor_email: null, expires_at: NOW,
    })).rejects.toThrow();
    const dump = JSON.stringify((await sequelize.query('SELECT * FROM brand_content_action_tokens'))[0]);
    expect(dump).not.toContain(raw);
    const row = await store.findByHash(hash(raw));
    expect(row.expires_at).toBeInstanceOf(Date);
    expect(row).toMatchObject({ revision: 2, action: 'approve', slot_id: slotId, actor_email: 'approver@example.com' });
  });
});
