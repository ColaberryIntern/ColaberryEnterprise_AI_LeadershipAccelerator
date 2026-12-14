/**
 * OPT-IN INTEGRATION TEST (BE4.2): the evening email's digest row against a real Postgres.
 *
 * The unit suite (approvalDigest.test.ts) runs on fakes. What only Postgres can prove:
 *  1. recordDigest is INSERT ... ON CONFLICT DO NOTHING on (brand_id, digest_date): two writes, one row, the first kept.
 *  2. digestExists sees that row, and only for its own brand and day.
 *  3. the unique key is real: a plain second insert is refused by the database.
 *  4. item_ids round-trips as a JSON array.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no DATABASE_URL it
 * SKIPS loudly. Never point it at production: it creates a brand and digest rows.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[approvalDigest.integration] SKIPPED: no DATABASE_URL. The one-row-per-day key needs a real Postgres.');
}

describeIfDb('Approval digest row (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check */
  let sequelize: any;
  let deps: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let brandId: string;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    deps = (await import('../approvalDigest')).defaultApprovalDigestDeps();
    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureBrandGovernanceSchema();
    expect((await ensureBrandContentSchema()).ok).toBe(true);

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('digest-it', 'Digest IT') ON CONFLICT (slug) DO NOTHING`);
    const tenantId = (await sequelize.query(`SELECT id FROM tenants WHERE slug = 'digest-it'`))[0][0].id;
    brandId = (await sequelize.query(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'digest-it-brand', 'Digest IT Brand', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      { replacements: { tenantId } },
    ))[0][0].id;
  });

  afterAll(async () => {
    await sequelize?.close();
  });

  it('two writes for one day leave one row (the first), and digestExists sees only that brand and day', async () => {
    const at = new Date('2027-01-04T00:05:00Z');
    expect(await deps.digestExists(brandId, '2027-01-03')).toBe(false);
    await deps.recordDigest({ brand_id: brandId, digest_date: '2027-01-03', sent_at: at, message_ref: 'first', item_ids: ['a', 'b'] });
    await deps.recordDigest({ brand_id: brandId, digest_date: '2027-01-03', sent_at: at, message_ref: 'second', item_ids: [] });
    const [rows] = await sequelize.query('SELECT message_ref, item_ids FROM content_approval_digests WHERE brand_id = :brandId', { replacements: { brandId } });
    expect(rows).toEqual([{ message_ref: 'first', item_ids: ['a', 'b'] }]);
    expect(await deps.digestExists(brandId, '2027-01-03')).toBe(true);
    expect(await deps.digestExists(brandId, '2027-01-04')).toBe(false);
    expect(await deps.digestExists('00000000-0000-4000-8000-000000000000', '2027-01-03')).toBe(false);
  });

  it('the database itself refuses a second row for the same brand and day', async () => {
    await expect(sequelize.query(
      `INSERT INTO content_approval_digests (brand_id, digest_date, sent_at) VALUES (:brandId, '2027-01-03', NOW())`,
      { replacements: { brandId } },
    )).rejects.toThrow();
  });

  it('reads the brand name for the subject', async () => {
    expect(await deps.brandName(brandId)).toBe('Digest IT Brand');
  });
});
