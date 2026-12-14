/**
 * OPT-IN INTEGRATION TEST (BE3.3): the planner's store against a real Postgres.
 *
 * The unit suite runs the planner on fakes that copy these guards. What only Postgres can prove:
 *  1. create() is INSERT ... ON CONFLICT DO NOTHING on (brand_id, local_date, slot_key): a second create is null.
 *  2. fill() moves the slot open -> planned and the idea new -> planned in ONE transaction, and when either
 *     guard misses (slot no longer open, idea no longer new) it rolls BOTH back and returns false.
 *  3. attachMix() writes the report to every slot of the week and nothing else.
 *
 * Runs under scripts/ci/runIntegrationSuites.js (one disposable database per suite). With no
 * DATABASE_URL it SKIPS loudly. Never point it at production: it creates brands and rows.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[brandPlanner.integration] SKIPPED: no DATABASE_URL. The guarded slot and idea writes need a real Postgres.');
}

describeIfDb('Brand planner store (requires DATABASE_URL)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- modules are imported after the DATABASE_URL check */
  let sequelize: any;
  let ideas: any;
  let plans: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  let tenantId: string;
  let brandId: string;

  const meta = (over: Record<string, unknown> = {}) => ({
    source: 'typed', source_ref: null, pillar: 'pov', state: 'new', capture_id: null, audio_key: null, transcription: null, note: false, ...over,
  });
  const slot = (local_date: string, slot_key = 'am') => ({
    tenant_id: tenantId, brand_id: brandId, local_date, slot_key, scheduled_for: new Date(`${local_date}T13:45:00Z`),
    pillar: 'pov', format: 'text', fallback_format: null, cta_audience: null, reason: 'No new idea for Point of view.',
  });
  const read = async (id: string) => (await sequelize.query('SELECT state, idea_item_id, format, reason, mix_report FROM content_plan_slots WHERE id = :id', { replacements: { id } }))[0][0];
  const ideaState = async (id: string) => (await sequelize.query("SELECT metadata->'idea'->>'state' AS s FROM content_items WHERE id = :id", { replacements: { id } }))[0][0].s;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ensureMultiTenantSchema } = await import('../../../db/ensureMultiTenantSchema');
    const { ensureContentOsSchema } = await import('../../../db/ensureContentOsSchema');
    const { ensureBrandGovernanceSchema } = await import('../../../db/ensureBrandGovernanceSchema');
    const { ensureBrandContentSchema } = await import('../../../db/ensureBrandContentSchema');
    ({ sequelizeIdeaStore: ideas } = await import('../ideaStore'));
    ({ sequelizePlanStore: plans } = await import('../plannerStore'));

    await ensureMultiTenantSchema();
    await ensureContentOsSchema();
    await ensureBrandGovernanceSchema();
    await ensureBrandContentSchema();

    await sequelize.query(`INSERT INTO tenants (slug, name) VALUES ('planner-it', 'Planner IT') ON CONFLICT (slug) DO NOTHING`);
    const [t] = await sequelize.query(`SELECT id FROM tenants WHERE slug = 'planner-it'`);
    tenantId = (t as Array<{ id: string }>)[0].id;
    const [rows] = await sequelize.query(
      `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
       VALUES (gen_random_uuid(), :tenantId, 'planner-it-brand', 'planner-it-brand', 'active', 'America/Chicago', NOW(), NOW())
       ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      { replacements: { tenantId } },
    );
    brandId = (rows as Array<{ id: string }>)[0].id;
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  const newIdea = async () => (await ideas.create({ tenant_id: tenantId, brand_id: brandId, title: 'Idea', body: 'Idea', actor_admin_id: null, meta: meta() })).id;

  it('create is idempotent on (brand, date, slot): the second create returns null and adds no row', async () => {
    const first = await plans.create(slot('2027-01-04'));
    expect(first).toEqual(expect.any(String));
    expect(await plans.create(slot('2027-01-04'))).toBeNull();
    const [c] = (await sequelize.query("SELECT count(*)::int AS n FROM content_plan_slots WHERE brand_id = :brandId AND local_date = '2027-01-04'", { replacements: { brandId } }))[0];
    expect(c.n).toBe(1);
    expect(await read(first)).toMatchObject({ state: 'open', idea_item_id: null });
  });

  it('fill moves the slot and the idea together, and a second fill of the same slot changes nothing', async () => {
    const slotId = await plans.create(slot('2027-01-05'));
    const ideaId = await newIdea();
    expect(await plans.fill(brandId, slotId, ideaId, { state: 'needs_media', format: 'image', reason: 'Needs media: posts as image until the video is ready.' })).toBe(true);
    expect(await read(slotId)).toMatchObject({ state: 'needs_media', idea_item_id: ideaId, format: 'image' });
    expect(await ideaState(ideaId)).toBe('planned');
    const other = await newIdea();
    expect(await plans.fill(brandId, slotId, other, { state: 'planned', format: 'text', reason: null })).toBe(false);
    expect(await read(slotId)).toMatchObject({ state: 'needs_media', idea_item_id: ideaId });
    expect(await ideaState(other)).toBe('new');
  });

  it('an idea that is no longer new rolls the slot write back: the slot stays open', async () => {
    const slotId = await plans.create(slot('2027-01-06'));
    const ideaId = await newIdea();
    await ideas.update(brandId, ideaId, { meta: meta({ state: 'dismissed' }) });
    expect(await plans.fill(brandId, slotId, ideaId, { state: 'planned', format: 'text', reason: null })).toBe(false);
    expect(await read(slotId)).toMatchObject({ state: 'open', idea_item_id: null, format: 'text' });
    expect(await ideaState(ideaId)).toBe('dismissed');
  });

  it('setOpenReason touches only open slots, and attachMix writes the report to the week only', async () => {
    const open = await plans.create(slot('2027-01-07'));
    const planned = await plans.create(slot('2027-01-07', 'pm'));
    await plans.fill(brandId, planned, await newIdea(), { state: 'planned', format: 'text', reason: null });
    await plans.setOpenReason(open, 'Still nothing.');
    await plans.setOpenReason(planned, 'Should not land.');
    expect((await read(open)).reason).toBe('Still nothing.');
    expect((await read(planned)).reason).toBeNull();
    await plans.attachMix(brandId, ['2027-01-07'], { ok: false, lines: ['Offer posts: 4 of 4 (cap 3) - OVER'] });
    expect((await read(open)).mix_report).toMatchObject({ ok: false });
    expect((await read(planned)).mix_report).toMatchObject({ ok: false });
    const outside = await plans.create(slot('2027-01-08'));
    expect((await read(outside)).mix_report).toBeNull();
  });
});
