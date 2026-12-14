/**
 * OPT-IN INTEGRATION TEST (BE6.4): the YouTube handoff and the comment digest against a real Postgres.
 *
 * What only Postgres can prove:
 *  1. publish writes only a delivered brief of the named brand, and ck_video_briefs_published holds;
 *  2. uq_video_briefs_brand_youtube: one video is recorded on one brief per brand;
 *  3. the channel upsert keeps one row per brand (uq_brand_youtube_channels_brand) and the second set replaces it;
 *  4. the comment digest's UNION reads a published video and a live LinkedIn post of the brand, and nothing of another.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no DATABASE_URL it SKIPS
 * loudly. Never point it at production: it creates brands and rows.
 */
import type { BriefDraft } from '../videoBriefBuild';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[youtubeHandoff.integration] SKIPPED: no DATABASE_URL. The publish guard, the video key and the digest reads need a real Postgres.');
}

describeIfDb('YouTube handoff and comment digest (requires DATABASE_URL)', () => {
  let sequelize: import('sequelize').Sequelize;
  let briefs: import('../videoBriefStore').BriefStore;
  let handoff: typeof import('../youtubeHandoff');
  let digest: typeof import('../commentDigest');
  let scriptHash: (s: string) => string;
  let tenantId: string;
  let brandId: string;
  let otherBrandId: string;
  const VID = 'dQw4w9WgXcQ';
  const NOW = new Date();

  const one = async <T>(sql: string, replacements: Record<string, unknown>): Promise<T> =>
    ((await sequelize.query(sql, { replacements }))[0] as T[])[0];

  const draft = (date: string, slotKey = 'pm'): BriefDraft => {
    const script = 'Open on the invoice pile. The agent reads it. You keep the approval.';
    return {
      slot_id: null, local_date: date, slot_key: slotKey, series_key: 'build_clips', series_name: 'Build clips', host: 'real',
      format: 'short', script_kind: 'outline', script, script_hash: scriptHash(script), hook: 'Invoices pile up', on_screen_text: ['Month end'],
      length_s_min: 30, length_s_max: 60, aspect_ratio: '9:16', next_step: 'Join the Monday build.', source_links: [], due_date: date,
      disclosure_line: null, blocked_topics: [], status: 'ready',
    };
  };
  const deliveredBrief = async (brand: string, date: string, slotKey = 'pm'): Promise<string> => {
    const id = (await briefs.insert(tenantId, brand, draft(date, slotKey))) as string;
    await sequelize.query(`UPDATE video_briefs SET status = 'delivered', delivered_at = NOW() WHERE id = :id`, { replacements: { id } });
    return id;
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureMediaLibrarySchema } = await import('../../../db/ensureMediaLibrarySchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensurePublishingSchema } = await import('../../../db/ensurePublishingSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    briefs = (await import('../videoBriefStore')).sqlBriefStore;
    handoff = await import('../youtubeHandoff');
    digest = await import('../commentDigest');
    ({ scriptHash } = await import('../videoBriefBuild'));

    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureMediaLibrarySchema();
    await ensureBrandGovernanceSchema();
    await ensurePublishingSchema();
    expect(await ensureBrandContentSchema()).toMatchObject({ ok: true, missingIndexes: [] });

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('handoff-it', 'Handoff IT') ON CONFLICT (slug) DO NOTHING`);
    tenantId = (await one<{ id: string }>(`SELECT id FROM tenants WHERE slug = 'handoff-it'`, {})).id;
    const brand = async (slug: string) => (await one<{ id: string }>(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, :slug, :slug, 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { tenantId, slug },
    )).id;
    brandId = await brand('handoff-it');
    otherBrandId = await brand('handoff-it-other');
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('publishes only a delivered brief of this brand, once; the same video cannot go on a second brief', async () => {
    const id = await deliveredBrief(brandId, '2027-02-02');
    const ready = (await briefs.insert(tenantId, brandId, draft('2027-02-03'))) as string;
    const video = { video_id: VID, url: `https://www.youtube.com/watch?v=${VID}` };
    expect(await handoff.sqlHandoffStore.publish(otherBrandId, id, video, null)).toBe(false);
    expect(await handoff.sqlHandoffStore.publish(brandId, ready, video, null)).toBe(false);
    expect(await handoff.sqlHandoffStore.publish(brandId, id, video, null)).toBe(true);
    expect(await handoff.sqlHandoffStore.publish(brandId, id, video, null)).toBe(false);
    expect(await handoff.sqlHandoffStore.get(brandId, id)).toMatchObject({ status: 'published', youtube_video_id: VID });

    const second = await deliveredBrief(brandId, '2027-02-04');
    await expect(handoff.sqlHandoffStore.publish(brandId, second, video, null))
      .rejects.toMatchObject({ parent: { constraint: 'uq_video_briefs_brand_youtube' } });
    await expect(sequelize.query(`UPDATE video_briefs SET status = 'published' WHERE id = :second`, { replacements: { second } }))
      .rejects.toMatchObject({ parent: { constraint: 'ck_video_briefs_published' } });
  });

  it('the channel is one row per brand; setting it again replaces it', async () => {
    await handoff.setYoutubeChannel(brandId, 'https://www.youtube.com/@First', null);
    await handoff.setYoutubeChannel(brandId, '@SplitTheWork', null);
    expect(await handoff.sqlHandoffStore.channel(brandId)).toEqual({ handle: '@splitthework', channel_url: 'https://www.youtube.com/@splitthework' });
    const n = await one<{ c: string }>(`SELECT count(*)::text AS c FROM brand_youtube_channels WHERE brand_id = :brandId`, { brandId });
    expect(n.c).toBe('1');
  });

  it('the comment digest reads the brand\'s published video and live LinkedIn post, and nothing of another brand', async () => {
    const item = await one<{ id: string }>(
      `INSERT INTO content_items (id, tenant_id, brand_id, title, status) VALUES (gen_random_uuid(), :tenantId, :brandId, 'Month end close', 'published') RETURNING id`, { tenantId, brandId },
    );
    const other = await one<{ id: string }>(
      `INSERT INTO content_items (id, tenant_id, brand_id, title, status) VALUES (gen_random_uuid(), :tenantId, :otherBrandId, 'Not ours', 'published') RETURNING id`, { tenantId, otherBrandId },
    );
    for (const [ci, ext] of [[item.id, 'urn:li:share:it-1'], [other.id, 'urn:li:share:it-2']]) {
      await sequelize.query(
        `INSERT INTO external_publications (tenant_id, content_item_id, provider, external_id, permalink, published_at, current_status, created_at, updated_at)
         VALUES (:tenantId, :ci, 'linkedin_member', :ext, :link, NOW(), 'live', NOW(), NOW())`,
        { replacements: { tenantId, ci, ext, link: `https://www.linkedin.com/feed/update/${ext}` } },
      );
    }
    const links = await digest.recentCommentLinks(brandId, NOW);
    expect(links.map((l) => `${l.network}:${l.url}`).sort()).toEqual([
      'linkedin:https://www.linkedin.com/feed/update/urn:li:share:it-1',
      `youtube:https://www.youtube.com/watch?v=${VID}`,
    ]);
  });
});
