/**
 * OPT-IN INTEGRATION TEST (BE6.2): the producer desk and the producer list against a real Postgres.
 *
 * The unit suites run on in-memory stores that copy these guards. What only Postgres can prove:
 *  1. the producer store reads only released briefs ('ready', 'delivered'); a brief waiting on Ali never comes back;
 *  2. deliver writes only a released brief of the named brand, and links the master (media_assets FK);
 *  3. a delivered avatar brief still satisfies ck_video_briefs_avatar_release (its approved script is the current one);
 *  4. deleting the master file unlinks it from the brief (ON DELETE SET NULL) instead of blocking the delete;
 *  5. uq_brand_content_producers_brand_admin: saving the same producer list twice, or the producer guard reading it,
 *     never duplicates a producer; the program view reads the list back sorted.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no DATABASE_URL it SKIPS
 * loudly. Never point it at production: it creates a brand and rows.
 */
import type { BriefDraft } from '../videoBriefBuild';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandProducerRole.integration] SKIPPED: no DATABASE_URL. The release filter, the deliver guard and the producer key need a real Postgres.');
}

describeIfDb('Producer desk (requires DATABASE_URL)', () => {
  let sequelize: import('sequelize').Sequelize;
  let briefs: import('../videoBriefStore').BriefStore;
  let producers: import('../producerDesk').ProducerStore;
  let programs: import('../programStore').ProgramStore;
  let scriptHash: (s: string) => string;
  let tenantId: string;
  let brandId: string;
  let otherBrandId: string;
  let n = 0;

  const P1 = '11111111-1111-4111-8111-1111111111b1';
  const P2 = '22222222-2222-4222-8222-2222222222b2';

  const draft = (date: string, over: Partial<BriefDraft> = {}): BriefDraft => {
    const script = over.script ?? 'Open on the invoice pile. The agent reads it. You keep the approval.';
    return {
      slot_id: null, local_date: date, slot_key: 'pm', series_key: 'build_clips', series_name: 'Build clips', host: 'real',
      format: 'short', script_kind: 'outline', script, script_hash: scriptHash(script), hook: 'Invoices pile up',
      on_screen_text: ['Month end'], length_s_min: 30, length_s_max: 60, aspect_ratio: '9:16', next_step: 'Join the Monday build.',
      source_links: [], due_date: date, disclosure_line: null, blocked_topics: [], status: 'ready', ...over,
    };
  };

  const fileAsset = async (brand: string): Promise<string> => {
    n += 1;
    const sha = `b62${String(n).padStart(61, '0')}`;
    const [rows] = await sequelize.query(
      `INSERT INTO media_assets (tenant_id, brand_id, storage_key, kind, mime_type, byte_size, checksum_sha256, alt_text, tags, metadata, created_at, updated_at)
       VALUES (:tenantId, :brand, :key, 'file', 'video/mp4', 1000, :sha, 'A master', '{video}', '{}', NOW(), NOW()) RETURNING id`,
      { replacements: { tenantId, brand, key: `media/${brand}/${sha}.mp4`, sha } },
    );
    return (rows as Array<{ id: string }>)[0].id;
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureMediaLibrarySchema } = await import('../../../db/ensureMediaLibrarySchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    briefs = (await import('../videoBriefStore')).sqlBriefStore;
    producers = (await import('../producerDesk')).sqlProducerStore;
    programs = (await import('../programStore')).sequelizeProgramStore;
    ({ scriptHash } = await import('../videoBriefBuild'));

    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureMediaLibrarySchema();
    await ensureBrandGovernanceSchema();
    expect(await ensureBrandContentSchema()).toMatchObject({ ok: true, missingIndexes: [] });

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('producer-it', 'Producer IT') ON CONFLICT (slug) DO NOTHING`);
    const [t] = await sequelize.query(`SELECT id FROM tenants WHERE slug = 'producer-it'`);
    tenantId = (t as Array<{ id: string }>)[0].id;
    const brand = async (slug: string) => {
      const [b] = await sequelize.query(
        `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
         VALUES (gen_random_uuid(), :tenantId, :slug, :slug, 'active', 'America/Chicago', NOW(), NOW())
         ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { replacements: { tenantId, slug } });
      return (b as Array<{ id: string }>)[0].id;
    };
    brandId = await brand('producer-it');
    otherBrandId = await brand('producer-it-other');
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('reads only released briefs: waiting on Ali and cancelled never come back', async () => {
    await briefs.insert(tenantId, brandId, draft('2026-12-15'));
    await briefs.insert(tenantId, brandId, draft('2026-12-16', { slot_key: 'am', host: 'avatar', script_kind: 'script', status: 'waiting_on_ali', script: 'Unapproved words.' }));
    await briefs.insert(tenantId, brandId, draft('2026-12-17', { status: 'cancelled' }));
    const seen = await producers.list(brandId, '2026-12-14', '2026-12-27');
    expect(seen.map((b) => `${b.local_date}:${b.status}`)).toEqual(['2026-12-15:ready']);
    expect(JSON.stringify(seen)).not.toContain('Unapproved words.');
  });

  it('deliver links the master to a released brief of this brand only; another brand or an unreleased brief writes nothing', async () => {
    const id = (await briefs.insert(tenantId, brandId, draft('2026-12-22'))) as string;
    const waiting = (await briefs.insert(tenantId, brandId, draft('2026-12-23', { host: 'avatar', script_kind: 'script', status: 'waiting_on_ali' }))) as string;
    const master = await fileAsset(brandId);
    expect(await producers.deliver(otherBrandId, id, master, P1)).toBe(false);
    expect(await producers.deliver(brandId, waiting, master, P1)).toBe(false);
    expect(await producers.deliver(brandId, id, master, P1)).toBe(true);
    expect(await producers.get(brandId, id)).toMatchObject({ status: 'delivered', master_asset_id: master });
    expect((await briefs.get(brandId, waiting))!.status).toBe('waiting_on_ali');
    const recut = await fileAsset(brandId);
    expect(await producers.deliver(brandId, id, recut, P1)).toBe(true); // a re-cut replaces it, still delivered
    expect((await producers.get(brandId, id))!.master_asset_id).toBe(recut);
  });

  it('a delivered avatar brief keeps its approved script: the release CHECK holds, and an unapproved one cannot be delivered', async () => {
    const id = (await briefs.insert(tenantId, brandId, draft('2026-12-29', { host: 'avatar', script_kind: 'script', status: 'waiting_on_ali', script: 'Approved words.' }))) as string;
    expect(await producers.deliver(brandId, id, await fileAsset(brandId), P1)).toBe(false);
    expect(await briefs.approve(brandId, id, scriptHash('Approved words.'), null)).toBe(true);
    expect(await producers.deliver(brandId, id, await fileAsset(brandId), P1)).toBe(true);
    await expect(sequelize.query(`UPDATE video_briefs SET script_approved_hash = NULL WHERE id = :id`, { replacements: { id } }))
      .rejects.toThrow(/ck_video_briefs_avatar_release/);
  });

  it('deleting the master file unlinks it from the brief instead of blocking the delete', async () => {
    const id = (await briefs.insert(tenantId, brandId, draft('2026-12-30'))) as string;
    const master = await fileAsset(brandId);
    await producers.deliver(brandId, id, master, P1);
    await sequelize.query(`DELETE FROM media_assets WHERE id = :master`, { replacements: { master } });
    expect((await producers.get(brandId, id))!.master_asset_id).toBeNull();
  });

  it('the producer list: saved twice is one row each, read back sorted; the key refuses a duplicate written around the store', async () => {
    await sequelize.query(
      `INSERT INTO brand_content_programs (tenant_id, brand_id) VALUES (:tenantId, :brandId) ON CONFLICT (brand_id) DO NOTHING`,
      { replacements: { tenantId, brandId } },
    );
    const program = (await programs.getByBrand(brandId))!;
    const first = await programs.applyEdit(program.id, { producer_admin_ids: [P2, P1] }, null);
    expect(first.changed).toEqual(['producer_admin_ids']);
    const again = await programs.applyEdit(program.id, { producer_admin_ids: [P1, P2] }, null);
    expect(again.changed).toEqual([]);
    expect((await programs.getByBrand(brandId))!.fields.producer_admin_ids).toEqual([P1, P2]);
    const [count] = await sequelize.query(`SELECT COUNT(*)::int AS c FROM brand_content_producers WHERE brand_id = :brandId`, { replacements: { brandId } });
    expect((count as Array<{ c: number }>)[0].c).toBe(2);
    await expect(sequelize.query(`INSERT INTO brand_content_producers (brand_id, admin_id) VALUES (:brandId, :p)`, { replacements: { brandId, p: P1 } }))
      .rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError', parent: { constraint: 'uq_brand_content_producers_brand_admin' } });
    const [history] = await sequelize.query(`SELECT COUNT(*)::int AS c FROM brand_content_program_edits WHERE program_id = :id`, { replacements: { id: program.id } });
    expect((history as Array<{ c: number }>)[0].c).toBe(1);
  });
});
