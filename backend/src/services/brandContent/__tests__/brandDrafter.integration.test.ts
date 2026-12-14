/**
 * OPT-IN INTEGRATION TEST (BE3.4): the drafter's guarded save against a real Postgres.
 *
 * What only Postgres can prove:
 *  1. save() creates the draft item, moves the slot to drafted and the idea planned -> used, all at once.
 *  2. A second save for the same slot is refused (slot_taken) and creates no second item.
 *  3. An idea Ali dismissed after planning is refused (idea_changed) and the whole save rolls back:
 *     no item, the slot still planned.
 *  4. draftable() returns only planned/needs_media slots ahead of now, with an idea and no item.
 *
 * Runs under scripts/ci/runIntegrationSuites.js. With no DATABASE_URL it SKIPS loudly. Never point it at
 * production: it creates brands and rows.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandDrafter.integration] SKIPPED: no DATABASE_URL. The guarded draft save needs a real Postgres.');
}

describeIfDb('Brand drafter store (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check */
  let sequelize: any;
  let ideas: any;
  let plans: any;
  let drafts: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let tenantId: string;
  let brandId: string;

  const meta = (over: Record<string, unknown> = {}) => ({
    source: 'typed', source_ref: null, pillar: 'pov', state: 'new', capture_id: null, audio_key: null, transcription: null, note: false, ...over,
  });
  const q = async (sql: string, replacements: Record<string, unknown>) => (await sequelize.query(sql, { replacements }))[0];

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    ({ sequelizeIdeaStore: ideas } = await import('../ideaStore'));
    ({ sequelizePlanStore: plans } = await import('../plannerStore'));
    ({ sequelizeDrafterStore: drafts } = await import('../drafterStore'));
    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureBrandGovernanceSchema();
    await ensureBrandContentSchema();
    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('drafter-it', 'Drafter IT') ON CONFLICT (slug) DO NOTHING`);
    tenantId = (await q(`SELECT id FROM tenants WHERE slug = 'drafter-it'`, {}))[0].id;
    brandId = (await q(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'drafter-it-brand', 'drafter-it-brand', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { tenantId },
    ))[0].id;
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  /** A slot planned with a fresh idea, the way the planner leaves it. */
  async function plannedSlot(date: string): Promise<{ slotId: string; ideaId: string }> {
    const ideaId = (await ideas.create({ tenant_id: tenantId, brand_id: brandId, title: 'Idea', body: 'The review used to take 5 days.', actor_admin_id: null, meta: meta() })).id;
    const slotId = await plans.create({
      tenant_id: tenantId, brand_id: brandId, local_date: date, slot_key: 'am', scheduled_for: new Date(`${date}T13:45:00Z`),
      pillar: 'pov', format: 'text', fallback_format: null, cta_audience: null, reason: null,
    });
    expect(await plans.fill(brandId, slotId, ideaId, { state: 'planned', format: 'text', reason: null })).toBe(true);
    return { slotId, ideaId };
  }
  const draft = (slotId: string, ideaId: string) => ({
    tenant_id: tenantId, brand_id: brandId, slot_id: slotId, idea_id: ideaId, title: 'Draft', body: 'The review used to take 5 days.',
    content_type: 'text', destination_url: null, metadata: { draft: { model: 'gpt-4o-mini', prompt_version: 'brand-draft-v1', idea_id: ideaId } },
  });

  it('draftable lists a planned future slot; save writes item, slot and idea together; a second save is refused', async () => {
    const { slotId, ideaId } = await plannedSlot('2027-02-01');
    const now = new Date('2027-01-31T12:00:00Z');
    const listed = await drafts.draftable(brandId, now, new Date('2027-02-14T00:00:00Z'));
    expect(listed.map((s: { id: string }) => s.id)).toContain(slotId);
    expect((await drafts.draftable(brandId, new Date('2027-02-02T00:00:00Z'), new Date('2027-02-14T00:00:00Z'))).map((s: { id: string }) => s.id)).not.toContain(slotId);

    const first = await drafts.save(draft(slotId, ideaId));
    expect(first).toMatchObject({ saved: true });
    const [slot] = await q('SELECT state, content_item_id FROM content_plan_slots WHERE id = :slotId', { slotId });
    expect(slot).toMatchObject({ state: 'drafted', content_item_id: first.item_id });
    const [item] = await q('SELECT status, brand_id, metadata FROM content_items WHERE id = :id', { id: first.item_id });
    expect(item).toMatchObject({ status: 'draft', brand_id: brandId });
    expect(item.metadata.draft).toMatchObject({ model: 'gpt-4o-mini', prompt_version: 'brand-draft-v1', idea_id: ideaId });
    expect((await q("SELECT metadata->'idea'->>'state' AS s FROM content_items WHERE id = :ideaId", { ideaId }))[0].s).toBe('used');

    expect(await drafts.save(draft(slotId, ideaId))).toEqual({ saved: false, reason: 'slot_taken' });
    expect((await q("SELECT count(*)::int AS n FROM content_items WHERE brand_id = :brandId AND status = 'draft'", { brandId }))[0].n).toBe(1);
  });

  it('an idea dismissed after planning rolls the whole save back: no item, the slot still planned', async () => {
    const { slotId, ideaId } = await plannedSlot('2027-02-02');
    await ideas.update(brandId, ideaId, { meta: meta({ state: 'dismissed' }) });
    const before = (await q("SELECT count(*)::int AS n FROM content_items WHERE brand_id = :brandId AND status = 'draft'", { brandId }))[0].n;
    expect(await drafts.save(draft(slotId, ideaId))).toEqual({ saved: false, reason: 'idea_changed' });
    expect((await q("SELECT count(*)::int AS n FROM content_items WHERE brand_id = :brandId AND status = 'draft'", { brandId }))[0].n).toBe(before);
    expect((await q('SELECT state, content_item_id FROM content_plan_slots WHERE id = :slotId', { slotId }))[0]).toMatchObject({ state: 'planned', content_item_id: null });
  });
});
