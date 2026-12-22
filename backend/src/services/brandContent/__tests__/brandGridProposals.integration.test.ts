/**
 * OPT-IN INTEGRATION TEST (Release 5, W4): grid proposals against a real Postgres.
 *
 * What only Postgres can prove:
 *  1. the unique key: the same change for the same week is one row however often it is inserted;
 *  2. a dismissal counts only inside its 28 days;
 *  3. approve end to end, in ONE transaction: the slot's field changes, programStore.applyEdit writes its program_edits row,
 *     the proposal is approved; a grid changed underneath is a 409 with nothing written; a failure after the edit rolls
 *     the grid change and its history row back.
 *
 * Runs under scripts/ci/runIntegrationSuites.js. With no DATABASE_URL it SKIPS loudly. Never point it at production.
 */
import type { ProposalDraft } from '../gridProposals';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) console.warn('[brandGridProposals.integration] SKIPPED: no DATABASE_URL. The unique key and the approve transaction need a real Postgres.');

describeIfDb('Grid proposals (requires DATABASE_URL)', () => {
  let sequelize: import('sequelize').Sequelize;
  let store: typeof import('../gridProposalStore');
  let programs: typeof import('../programStore');
  let tenantId: string;
  let brandId: string;
  let otherBrandId: string;
  const rows = async <T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> => (await sequelize.query(sql, { replacements }))[0] as T[];
  const brandRow = async (slug: string): Promise<string> => (await rows<{ id: string }>(
    `INSERT INTO brands (id, tenant_id, slug, name, status, timezone, created_at, updated_at)
     VALUES (gen_random_uuid(), :tenantId, :slug, :slug, 'active', 'America/Chicago', NOW(), NOW())
     ON CONFLICT (tenant_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`, { tenantId, slug },
  ))[0].id;
  const GRID = {
    slot_times_local: { am: '07:45', pm: '12:15' },
    slots: [{ day: 'mon', slot_key: 'am', pillar: 'teardown', format: 'document' }, { day: 'wed', slot_key: 'am', pillar: 'pov', format: 'text' }],
  };
  const draft = (over: Partial<ProposalDraft> = {}): ProposalDraft => ({
    brand_id: brandId, week_start: '2027-02-01', slot_key: 'wed.am', field: 'format', from_value: 'text', to_value: 'document',
    reason: 'Format "text" trailed two weeks running.', evidence: { week: '2027-02-01' } as ProposalDraft['evidence'], ...over,
  });
  const idOf = async (d: ProposalDraft) => (await rows<{ id: string }>(
    `SELECT id FROM brand_content_grid_proposals WHERE brand_id = :b AND week_start = :w AND slot_key = :s AND to_value = :t`,
    { b: d.brand_id, w: d.week_start, s: d.slot_key, t: d.to_value },
  ))[0].id;
  const grid = async () => (await programs.sequelizeProgramStore.getByBrand(brandId))!.fields.slot_grid as typeof GRID;
  const edits = async () => (await rows<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM brand_content_program_edits e JOIN brand_content_programs p ON p.id = e.program_id WHERE p.brand_id = :brandId`, { brandId },
  ))[0].n;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    await (await import('../../../db/ensureMultiTenantSchema')).ensureMultiTenantSchema();
    await (await import('../../../db/ensureContentOsSchema')).ensureContentOsSchema();
    await (await import('../../../db/ensureBrandGovernanceSchema')).ensureBrandGovernanceSchema();
    await (await import('../../../db/ensureBrandContentSchema')).ensureBrandContentSchema();
    store = await import('../gridProposalStore');
    programs = await import('../programStore');
    await rows(`INSERT INTO tenants (slug, name) VALUES ('colaberry', 'Colaberry') ON CONFLICT (slug) DO NOTHING`);
    tenantId = (await rows<{ id: string }>(`SELECT id FROM tenants WHERE slug = 'colaberry'`))[0].id;
    brandId = await brandRow('split-the-work');
    otherBrandId = await brandRow('another-brand');
    await rows(`INSERT INTO brand_content_programs (tenant_id, brand_id, slot_grid) VALUES (:tenantId, :brandId, CAST(:grid AS JSONB)) ON CONFLICT (brand_id) DO NOTHING`,
      { tenantId, brandId, grid: JSON.stringify(GRID) });
  }, 180_000);

  afterAll(async () => { await sequelize?.close(); });

  it('the same change for the same week is one row; another week is another row', async () => {
    const s = store.sequelizeProposalStore;
    expect(await s.insert(draft())).toBe(true);
    expect(await s.insert(draft())).toBe(false);
    expect(await Promise.all([s.insert(draft({ week_start: '2027-02-08' })), s.insert(draft({ week_start: '2027-02-08' }))])).toEqual(expect.arrayContaining([true, false]));
    expect((await s.pending(brandId)).map((p) => p.week_start)).toEqual(['2027-02-01', '2027-02-08']);
    expect(await s.pending(otherBrandId)).toEqual([]);
  });

  it('a dismissal counts inside its window only', async () => {
    const s = store.sequelizeProposalStore;
    const d = draft({ week_start: '2027-01-04', to_value: 'long_text' });
    await s.insert(d);
    await rows(`UPDATE brand_content_grid_proposals SET state = 'dismissed', decided_at = '2027-01-05T12:00:00Z' WHERE id = :id`, { id: await idOf(d) });
    expect(await s.dismissedSince(d, new Date('2027-01-04T12:00:00Z'))).toBe(true);
    expect(await s.dismissedSince(d, new Date('2027-01-06T12:00:00Z'))).toBe(false);
    expect(await s.dismissedSince({ ...d, to_value: 'document' }, new Date('2027-01-04T12:00:00Z'))).toBe(false);
  });

  it('a grid changed underneath is 409 and nothing is written', async () => {
    const d = draft({ week_start: '2027-01-11', slot_key: 'mon.am', from_value: 'text' }); // mon.am holds document, not text
    await store.sequelizeProposalStore.insert(d);
    const before = await edits();
    await expect(store.decideProposal(brandId, await idOf(d), 'approve', null, store.sequelizeProposalStore)).rejects.toMatchObject({ status: 409 });
    expect([await edits(), (await grid()).slots[0].format]).toEqual([before, 'document']);
  });

  it('a failure after the edit rolls the grid and its history row back; the proposal stays pending', async () => {
    const id = await idOf(draft());
    const before = await edits();
    const failing: import('../gridProposalStore').ProposalStore = {
      ...store.sequelizeProposalStore,
      transaction: (fn) => store.sequelizeProposalStore.transaction((tx) => fn({ ...tx, markDecided: async () => { throw Object.assign(new Error('boom'), { name: 'SequelizeDatabaseError' }); } })),
    };
    await expect(store.decideProposal(brandId, id, 'approve', null, failing)).rejects.toMatchObject({ name: 'SequelizeDatabaseError' });
    expect([await edits(), (await grid()).slots[1].format]).toEqual([before, 'text']);
    expect((await store.sequelizeProposalStore.pending(brandId)).some((p) => p.id === id)).toBe(true);
  });

  it('approve changes one slot field, writes one program_edits row, and a second approve is a no-op', async () => {
    const id = await idOf(draft());
    const before = await edits();
    expect(await store.decideProposal(brandId, id, 'approve', null, store.sequelizeProposalStore)).toEqual({ id, state: 'approved', changed: true });
    expect((await grid()).slots).toEqual([GRID.slots[0], { ...GRID.slots[1], format: 'document' }]);
    expect(await edits()).toBe(before + 1);
    expect(await store.decideProposal(brandId, id, 'approve', null, store.sequelizeProposalStore)).toEqual({ id, state: 'approved', changed: false });
    expect(await edits()).toBe(before + 1);
    await expect(store.decideProposal(otherBrandId, id, 'dismiss', null, store.sequelizeProposalStore)).rejects.toMatchObject({ status: 404 });
  });
});
