/**
 * OPT-IN INTEGRATION TEST (BE6.3): the cross-post step against a real Postgres.
 *
 * The unit suite runs crossPostMaster on an in-memory store. What only Postgres can prove:
 *  1. the brief read joins the master's kind and the slot's post and its status;
 *  2. the package lands in video_briefs.package, and only on a delivered brief;
 *  3. markDraft writes metadata.draft.host and disclosure_line only while the post is editable (the IN list binds);
 *  4. the attach is idempotent: delivering again leaves one content_item_media row.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no DATABASE_URL it SKIPS
 * loudly. Never point it at production: it creates a brand and rows.
 */
import type { BriefDraft } from '../videoBriefBuild';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[crossPost.integration] SKIPPED: no DATABASE_URL. The package write, the draft mark and the attach need a real Postgres.');
}

describeIfDb('Cross-post a delivered master (requires DATABASE_URL)', () => {
  let sequelize: import('sequelize').Sequelize;
  let briefs: import('../videoBriefStore').BriefStore;
  let producers: import('../producerDesk').ProducerStore;
  let cross: typeof import('../crossPost');
  let scriptHash: (s: string) => string;
  let tenantId: string;
  let brandId: string;
  let n = 0;
  const P1 = '11111111-1111-4111-8111-1111111111c1';
  const CTX = { brand_name: 'Split the Work', playlists: ['Build clips'], disclosure_line: 'Presented by my AI avatar.' };

  const draft = (date: string, slotId: string): BriefDraft => {
    const script = 'Open on the invoice pile. The agent reads it. You keep the approval.';
    return {
      slot_id: slotId, local_date: date, slot_key: 'pm', series_key: 'build_clips', series_name: 'Build clips', host: 'real',
      format: 'short', script_kind: 'outline', script, script_hash: scriptHash(script), hook: 'Invoices pile up before month end',
      on_screen_text: ['Month end'], length_s_min: 30, length_s_max: 60, aspect_ratio: '9:16', next_step: 'Join the Monday build.',
      source_links: [], due_date: date, disclosure_line: null, blocked_topics: [], status: 'ready',
    };
  };

  const one = async <T>(sql: string, replacements: Record<string, unknown>): Promise<T> =>
    ((await sequelize.query(sql, { replacements }))[0] as T[])[0];

  /** A slot on `date` whose post is in `status`, and a delivered brief for it. */
  async function deliveredBrief(date: string, status: string, kind: 'file' | 'link' = 'file') {
    n += 1;
    const item = await one<{ id: string }>(
      `INSERT INTO content_items (id, tenant_id, brand_id, title, canonical_body, status, metadata)
       VALUES (gen_random_uuid(), :tenantId, :brandId, 'Video post', 'Month end close, rebuilt.', :status, CAST(:meta AS JSONB)) RETURNING id`,
      { tenantId, brandId, status, meta: JSON.stringify({ draft: { slot_id: 'x', video: true } }) },
    );
    const slot = await one<{ id: string }>(
      `INSERT INTO content_plan_slots (tenant_id, brand_id, local_date, slot_key, scheduled_for, pillar, format, state, content_item_id)
       VALUES (:tenantId, :brandId, :date, 'pm', :at, 'pov', 'video', 'drafted', :item) RETURNING id`,
      { tenantId, brandId, date, at: `${date}T22:00:00Z`, item: item.id },
    );
    const briefId = (await briefs.insert(tenantId, brandId, draft(date, slot.id))) as string;
    const sha = `c63${String(n).padStart(61, '0')}`;
    // media_assets_kind_shape: a file has a storage key and no URL; a link has a URL and no storage key.
    const asset = kind === 'file'
      ? await one<{ id: string }>(
        `INSERT INTO media_assets (tenant_id, brand_id, storage_key, kind, mime_type, byte_size, checksum_sha256, alt_text, tags, metadata, created_at, updated_at)
         VALUES (:tenantId, :brandId, :key, 'file', 'video/mp4', 1000, :sha, 'A master', '{video}', '{}', NOW(), NOW()) RETURNING id`,
        { tenantId, brandId, key: `media/${brandId}/${sha}.mp4`, sha },
      )
      : await one<{ id: string }>(
        `INSERT INTO media_assets (tenant_id, brand_id, kind, source_url, mime_type, byte_size, checksum_sha256, alt_text, tags, metadata, created_at, updated_at)
         VALUES (:tenantId, :brandId, 'link', :url, 'text/uri-list', 0, :sha, 'A master', '{video}', '{}', NOW(), NOW()) RETURNING id`,
        { tenantId, brandId, url: `https://example.test/share/${sha}`, sha },
      );
    expect(await producers.deliver(brandId, briefId, asset.id, P1)).toBe(true);
    return { itemId: item.id, briefId, assetId: asset.id };
  }

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureMarketingTrackingSchema } = await import('../../../db/ensureMarketingTrackingSchema');
    const { ensureMediaLibrarySchema } = await import('../../../db/ensureMediaLibrarySchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    briefs = (await import('../videoBriefStore')).sqlBriefStore;
    producers = (await import('../producerDesk')).sqlProducerStore;
    cross = await import('../crossPost');
    ({ scriptHash } = await import('../videoBriefBuild'));

    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureMarketingTrackingSchema();
    await ensureMediaLibrarySchema();
    await ensureBrandGovernanceSchema();
    expect(await ensureBrandContentSchema()).toMatchObject({ ok: true, missingIndexes: [] });

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('crosspost-it', 'Cross-post IT') ON CONFLICT (slug) DO NOTHING`);
    tenantId = (await one<{ id: string }>(`SELECT id FROM tenants WHERE slug = 'crosspost-it'`, {})).id;
    brandId = (await one<{ id: string }>(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'crosspost-it', 'crosspost-it', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { tenantId },
    )).id;
    // BE7.1: the video's links may only point at a registered brand domain.
    const { brandLandingUrl } = await import('../trackedLinks');
    const { BrandDomain } = await import('../../../models');
    await BrandDomain.create({ tenant_id: tenantId, brand_id: brandId, hostname: new URL(brandLandingUrl()).hostname, purpose: 'web' } as never);
    (await import('../../journeyLinkRewriter')).__resetLinkableHostnameCache();
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('packages the brief, marks the editable draft and attaches the master once, however often it runs', async () => {
    const { itemId, briefId, assetId } = await deliveredBrief('2027-01-12', 'draft');
    const first = await cross.crossPostMaster(brandId, briefId, cross.sqlCrossPostStore, CTX);
    expect(first).toMatchObject({ linkedin: 'attached', content_item_id: itemId, package_check: { ok: true } });
    const again = await cross.crossPostMaster(brandId, briefId, cross.sqlCrossPostStore, CTX);
    expect(again!.linkedin).toBe('already_attached');
    // BE7.1: the same two links both times, on this brief's date and series.
    expect(again!.package).toEqual(first!.package);
    const minted = await one<{ n: number; content: string }>(
      `SELECT count(*)::int AS n, min(utm_content) AS content FROM tracked_links WHERE brand_id = :brandId AND metadata->>'ref' = :briefId`, { brandId, briefId });
    expect(minted).toEqual({ n: 2, content: 'build_clips_2027-01-12' });

    const row = await one<{ title: string; playlist: string }>(`SELECT package->>'title' AS title, package->>'playlist' AS playlist FROM video_briefs WHERE id = :briefId`, { briefId });
    expect(row).toEqual({ title: 'Invoices pile up before month end', playlist: 'Build clips' });
    const meta = await one<{ host: string; line: string; video: boolean }>(
      `SELECT metadata->'draft'->>'host' AS host, metadata->'draft'->>'disclosure_line' AS line, (metadata->'draft'->>'video')::boolean AS video FROM content_items WHERE id = :itemId`, { itemId },
    );
    expect(meta).toEqual({ host: 'real', line: 'Presented by my AI avatar.', video: true });
    const media = await one<{ c: string }>(`SELECT count(*)::text AS c FROM content_item_media WHERE content_item_id = :itemId AND media_asset_id = :assetId`, { itemId, assetId });
    expect(media.c).toBe('1');
  });

  it('an approved post is left exactly as approved; a link master is never attached', async () => {
    const approved = await deliveredBrief('2027-01-13', 'approved');
    expect((await cross.crossPostMaster(brandId, approved.briefId, cross.sqlCrossPostStore, CTX))!.linkedin).toBe('not_editable');
    const meta = await one<{ host: string | null }>(`SELECT metadata->'draft'->>'host' AS host FROM content_items WHERE id = :id`, { id: approved.itemId });
    expect(meta.host).toBeNull();
    const pkg = await one<{ has: boolean }>(`SELECT package IS NOT NULL AS has FROM video_briefs WHERE id = :id`, { id: approved.briefId });
    expect(pkg.has).toBe(true);

    const link = await deliveredBrief('2027-01-14', 'draft', 'link');
    expect((await cross.crossPostMaster(brandId, link.briefId, cross.sqlCrossPostStore, CTX))!.linkedin).toBe('link_master');
    const media = await one<{ c: string }>(`SELECT count(*)::text AS c FROM content_item_media WHERE content_item_id = :id`, { id: link.itemId });
    expect(media.c).toBe('0');
  });

  it('a brief that is not delivered gets no package', async () => {
    const slot = await one<{ id: string }>(
      `INSERT INTO content_plan_slots (tenant_id, brand_id, local_date, slot_key, scheduled_for, pillar, format, state)
       VALUES (:tenantId, :brandId, '2027-01-15', 'pm', '2027-01-15T22:00:00Z', 'pov', 'video', 'planned') RETURNING id`, { tenantId, brandId },
    );
    const briefId = (await briefs.insert(tenantId, brandId, draft('2027-01-15', slot.id))) as string;
    expect(await cross.crossPostMaster(brandId, briefId, cross.sqlCrossPostStore, CTX)).toBeNull();
    expect(await cross.sqlCrossPostStore.savePackage(brandId, briefId, {} as never)).toBe(false);
  });
});
