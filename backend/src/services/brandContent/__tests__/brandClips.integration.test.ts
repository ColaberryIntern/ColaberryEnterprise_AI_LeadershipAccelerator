/**
 * OPT-IN INTEGRATION TEST (BE5.3): the clip store against a real Postgres.
 *
 * The unit suites run clips on an in-memory store. What only Postgres can prove:
 *  1. uq_clip_suggestions_source_range makes a second (or concurrent) insert of the same windows add nothing, and the
 *     CHECK refuses a window outside 30 to 90 seconds.
 *  2. accept, five clicks at once: ONE derived media asset (derived_from_id = the source), every click gets the same one,
 *     and the file clip's asset is spec_only; a link source's derived asset is a link at the clip's window.
 *  3. adjust and dismiss change only a suggested clip; adjusting onto another clip's window is a unique violation.
 *  4. claimCut hands a queued clip to exactly one of two workers; finishCut turns the derived asset into the cut file
 *     (kind file, spec_only false) and the media_assets_kind_shape constraint accepts it; failStaleCuts requeues.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no
 * DATABASE_URL it SKIPS loudly. Never point it at production: it creates brands and rows.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandClips.integration] SKIPPED: no DATABASE_URL. The unique window, the accept transaction and row locking need a real Postgres.');
}

describeIfDb('Brand clip store (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check */
  let sequelize: any;
  let store: any;
  let derivedFor: any;
  let buildClipSpec: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let tenantId: string;
  let brandId: string;
  let n = 0;

  const asset = async (kind: 'file' | 'link'): Promise<string> => {
    n += 1;
    const sha = String(n).padStart(64, '0');
    const [rows] = await sequelize.query(
      kind === 'file'
        ? `INSERT INTO media_assets (tenant_id, brand_id, storage_key, kind, mime_type, byte_size, checksum_sha256, alt_text, tags, metadata, created_at, updated_at)
           VALUES (:tenantId, :brandId, :key, 'file', 'video/mp4', 1000, :sha, 'An upload', '{video}', '{}', NOW(), NOW()) RETURNING id`
        : `INSERT INTO media_assets (tenant_id, brand_id, storage_key, kind, source_url, mime_type, alt_text, tags, metadata, created_at, updated_at)
           VALUES (:tenantId, :brandId, NULL, 'link', :url, 'text/uri-list', 'A link', '{video}', '{}', NOW(), NOW()) RETURNING id`,
      { replacements: { tenantId, brandId, key: `media/${brandId}/${sha}.mp4`, sha, url: `https://video.example/v/${n}` } },
    );
    return (rows as Array<{ id: string }>)[0].id;
  };
  const windows = (source: string) => [
    { brand_id: brandId, source_asset_id: source, start_ms: 60_000, end_ms: 110_000, hook: 'Hook one', problem: 'Problem one', confidence: 'lower' },
    { brand_id: brandId, source_asset_id: source, start_ms: 300_000, end_ms: 350_000, hook: 'Hook two', problem: 'Problem two', confidence: 'lower' },
  ];
  const plan = (cutter: boolean) => (row: unknown, src: unknown) => {
    const spec = buildClipSpec(row, []);
    return { ...derivedFor(row, src, spec, cutter), spec };
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureMediaLibrarySchema } = await import('../../../db/ensureMediaLibrarySchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    store = (await import('../clipStore')).sqlClipStore;
    ({ derivedFor } = await import('../clipSuggest'));
    ({ buildClipSpec } = await import('../clipRules'));

    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureMediaLibrarySchema();
    await ensureBrandGovernanceSchema();
    const schema = await ensureBrandContentSchema();
    expect(schema).toMatchObject({ ok: true, missingIndexes: [] });

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('clips-it', 'Clips IT') ON CONFLICT (slug) DO NOTHING`);
    const [t] = await sequelize.query(`SELECT id FROM tenants WHERE slug = 'clips-it'`);
    tenantId = (t as Array<{ id: string }>)[0].id;
    const [b] = await sequelize.query(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'clips-it', 'Clips IT', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { replacements: { tenantId } });
    brandId = (b as Array<{ id: string }>)[0].id;
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('the same windows twice, or at once: inserted once; a 20 second window is refused by the CHECK', async () => {
    const src = await asset('file');
    const counts = await Promise.all([store.insertMany(windows(src)), store.insertMany(windows(src))]);
    expect(counts.reduce((a: number, c: number) => a + c, 0)).toBe(2);
    expect(await store.insertMany(windows(src))).toBe(0);
    expect(await store.listBySource(brandId, src)).toHaveLength(2);
    await expect(store.insertMany([{ ...windows(src)[0], start_ms: 0, end_ms: 20_000 }])).rejects.toThrow();
  });

  it('accept, five clicks at once: one derived asset, the same for every click, spec only, derived from the source', async () => {
    const src = await asset('file');
    await store.insertMany(windows(src));
    const [first] = await store.listBySource(brandId, src);
    const outs: Array<{ row: { derived_asset_id: string; spec: Record<string, unknown> | null }; already: boolean }> = await Promise.all(Array.from({ length: 5 }, () => store.accept(brandId, first.id, plan(false), null)));
    expect(new Set(outs.map((o) => o.row.derived_asset_id)).size).toBe(1);
    expect(outs.filter((o) => !o.already)).toHaveLength(1);
    const [[d]] = await sequelize.query('SELECT kind, storage_key, derived_from_id, tags, metadata FROM media_assets WHERE derived_from_id = :src', { replacements: { src } });
    expect(d).toMatchObject({ kind: 'file', derived_from_id: src, tags: ['clip'] });
    expect(d.metadata.clip).toMatchObject({ spec_only: true, start_ms: 60_000, end_ms: 110_000 });
    expect(outs[0].row).toMatchObject({ status: 'accepted', produce_status: 'spec_only' });
    expect(outs[0].row.spec).toMatchObject({ start_ms: 60_000, end_ms: 110_000 });
  });

  it('a link source: the derived asset is a link at the clip window, and accepting another clip of it works', async () => {
    const src = await asset('link');
    await store.insertMany(windows(src));
    const clips = await store.listBySource(brandId, src);
    for (const c of clips) await store.accept(brandId, c.id, plan(true), null);
    const [rows] = await sequelize.query('SELECT kind, source_url FROM media_assets WHERE derived_from_id = :src ORDER BY source_url', { replacements: { src } });
    expect(rows).toEqual([
      { kind: 'link', source_url: expect.stringMatching(/#t=300,350$/) },
      { kind: 'link', source_url: expect.stringMatching(/#t=60,110$/) },
    ]);
  });

  it('adjust and dismiss touch only a suggested clip; adjusting onto a taken window is a unique violation', async () => {
    const src = await asset('file');
    await store.insertMany(windows(src));
    const [a, b] = await store.listBySource(brandId, src);
    await expect(store.adjust(brandId, a.id, b.start_ms, b.end_ms)).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
    expect(await store.adjust(brandId, a.id, 50_000, 100_000)).toMatchObject({ start_ms: 50_000, end_ms: 100_000 });
    expect(await store.dismiss(brandId, b.id)).toMatchObject({ status: 'dismissed' });
    expect(await store.dismiss(brandId, b.id)).toBeNull();
    expect(await store.adjust(brandId, b.id, 0, 40_000)).toBeNull();
  });

  it('claimCut hands a queued clip to one of two workers; finishCut makes the derived asset the cut file; failStaleCuts requeues', async () => {
    const src = await asset('file');
    await store.insertMany(windows(src));
    const [c] = await store.listBySource(brandId, src);
    await store.accept(brandId, c.id, plan(true), null);
    const claims: Array<{ id: string } | null> = await Promise.all([store.claimCut([]), store.claimCut([])]);
    const mine = claims.filter((x) => x && x.id === c.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ produce_status: 'cutting', produce_attempts: 1 });
    expect(await store.claimCut([c.id])).toBeNull();

    await sequelize.query(`UPDATE clip_suggestions SET updated_at = NOW() - interval '2 hours' WHERE id = :id`, { replacements: { id: c.id } });
    expect(await store.failStaleCuts(new Date(Date.now() - 30 * 60_000), 3)).toBe(1);
    expect((await store.get(brandId, c.id)).produce_status).toBe('queued');

    const again = await store.claimCut([]);
    await store.finishCut(again, { storage_key: `media/${brandId}/${'c'.repeat(64)}.mp4`, byte_size: 2_000_000, duration_ms: 50_000, sha256: 'c'.repeat(64) });
    expect(await store.get(brandId, c.id)).toMatchObject({ produce_status: 'cut', produce_error: null });
    const [[d]] = await sequelize.query('SELECT kind, storage_key, source_url, mime_type, duration_ms, metadata FROM media_assets WHERE id = :id', { replacements: { id: again.derived_asset_id } });
    expect(d).toMatchObject({ kind: 'file', storage_key: `media/${brandId}/${'c'.repeat(64)}.mp4`, source_url: null, mime_type: 'video/mp4' });
    expect(d.metadata.clip.spec_only).toBe(false);
    expect(d.metadata.cut_sha256).toBe('c'.repeat(64));
  });
});
