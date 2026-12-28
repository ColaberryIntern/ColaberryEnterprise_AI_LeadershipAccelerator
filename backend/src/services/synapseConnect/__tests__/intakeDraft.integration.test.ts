/**
 * SC9.1 integration tier: the draft intake and its claim-first promotion against real Postgres. The Synapse Connect
 * tables come from the real ensure statements (so the draft table's DDL, unique index and foreign key are the shipped
 * ones); enterprise_intakes comes from its model. Real: sequelizeDraftStore (the INSERT ... ON CONFLICT and the
 * conditional claim UPDATE) and defaultDraftDeps' card load and intake lookups. Faked and counted: the intake create
 * (it inserts a real enterprise_intakes row and counts a "Basecamp list"), the person and the org lookup.
 *
 * Running it: CI's integration tier gives this suite its own database. With no DATABASE_URL it SKIPS and says so.
 * Never point it at production: it creates and truncates tables.
 */
import type { ModelStatic, Model } from 'sequelize';

jest.setTimeout(180_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[intakeDraft.integration] SKIPPED: no DATABASE_URL. It is NOT evidence that drafts and promotion behave unless it ran.');
}

describeIfDb('draft intake and promotion against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let draft: typeof import('../intakeDraft');
  let wiring: typeof import('../intakeDraftDeps');
  let EnterpriseIntake: ModelStatic<Model> & { create: (v: Record<string, unknown>) => Promise<Model>; count: (o?: unknown) => Promise<number> };
  const SOURCE = '0f1e0000-0000-4000-8000-0000000000d1';
  const SESSION = '5e550000-0000-4000-8000-0000000000d1';
  const COMPLETE = { fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', phone: '214-555-0100', process: 'Estimates', consentContact: true };
  let lists = 0;
  let n = 0;

  const explain = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    try { return await run(); } catch (err) { throw new Error(`${what} failed: ${(err as Error).message}`); }
  };
  async function createFromModel(model: ModelStatic<Model>): Promise<void> {
    const attrs: Record<string, Record<string, unknown>> = {};
    for (const [key, a] of Object.entries(model.getAttributes())) {
      const def = a as unknown as Record<string, unknown>;
      attrs[String(def.field ?? key)] = {
        type: def.type, allowNull: def.allowNull, primaryKey: def.primaryKey, autoIncrement: def.autoIncrement,
        ...(def.defaultValue !== undefined ? { defaultValue: def.defaultValue } : {}),
      };
    }
    await explain(`creating ${model.getTableName()}`, () => sequelize.getQueryInterface().createTable(model.getTableName() as string, attrs as never));
  }

  /** A create that behaves like createEnterpriseIntake for counting: one intake row, one "Basecamp list". */
  const createIntake = async (answers: Record<string, unknown>): Promise<string> => {
    const row = await EnterpriseIntake.create({ full_name: answers.fullName, email: String(answers.email).toLowerCase(), company: answers.company, phone: answers.phone, process: answers.process, status: 'form' });
    lists += 1;
    return String(row.get('id'));
  };
  const deps = (over: Partial<import('../intakeDraft').DraftDeps> = {}): import('../intakeDraft').DraftDeps => ({
    ...wiring.defaultDraftDeps,
    loadPerson: async () => ({ fullName: 'Dana Reyes', email: 'Dana@Example.com', company: 'Reyes Builders' }),
    orgIdFor: async () => null,
    createIntake,
    ...over,
  });
  const newDraft = async (answers: Record<string, unknown> = COMPLETE, extra: Record<string, unknown> = {}): Promise<string> => {
    n += 1;
    const [r] = await sequelize.query(
      `INSERT INTO enterprise_intake_drafts (enrollment_id, answers, lead_id, promoting_at, promote_attempts)
       VALUES (:e, CAST(:a AS JSONB), :lead, :at, :tries) RETURNING id`,
      { replacements: { e: `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`, a: JSON.stringify(answers), lead: extra.lead ?? null, at: extra.at ?? null, tries: extra.tries ?? 0 } },
    ) as [Array<{ id: string }>, unknown];
    return r[0].id;
  };
  const draftRow = async (id: string) => ((await sequelize.query('SELECT * FROM enterprise_intake_drafts WHERE id = :id', { replacements: { id } }))[0] as Array<Record<string, unknown>>)[0];

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    draft = await import('../intakeDraft');
    wiring = await import('../intakeDraftDeps');
    EnterpriseIntake = (await import('../../../models/EnterpriseIntake')).default as unknown as typeof EnterpriseIntake;
    const { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } = await import('../../../db/ensureSynapseConnectSchema');
    await explain('pgcrypto', () => sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'));
    for (const sql of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) await explain(sql.split('\n')[0].slice(0, 80), () => sequelize.query(sql));
    await createFromModel(EnterpriseIntake);
    await sequelize.query(`INSERT INTO field_lead_sources (id, slug, code, name, kind, is_default, is_active) VALUES (:id, 'chamber-2027', 'c9d1', 'Chamber', 'event', false, true)`, { replacements: { id: SOURCE } });
    await sequelize.query(
      `INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, model_calls, answer_text, profile, selected_key, inputs, lead_id, created_at, updated_at)
       VALUES (:id, :s, '7c0e0000-0000-4000-8000-0000000000d1', 0, 'We retype every bid.', CAST(:p AS JSONB), 'construction.faster_estimates', CAST(:i AS JSONB), 77, NOW(), NOW())`,
      { replacements: { id: SESSION, s: SOURCE, p: JSON.stringify({ industry_id: 'construction', size: '40 people', place: null, problems: [], custom_problem: null }), i: JSON.stringify({ perWeek: 12, minutesEach: 45, hourlyRate: 60, recovery: 0.5 }) } });
  });

  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });

  beforeEach(async () => {
    await sequelize.query('TRUNCATE enterprise_intake_drafts, enterprise_intakes');
    lists = 0;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  const INPUT = { sessionId: SESSION, enrollmentId: 'e1000000-0000-4000-8000-000000000001', correlationId: 'corr-sc91-int-01' };

  it('two claims at once make one draft, prefilled from the real card visit, and nothing else', async () => {
    const results = await Promise.all([draft.createDraftAtClaim(INPUT, deps()), draft.createDraftAtClaim(INPUT, deps())]);
    expect(results.sort()).toEqual(['created', 'exists']);
    const [rows] = await sequelize.query('SELECT * FROM enterprise_intake_drafts') as [Array<Record<string, unknown>>, unknown];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ lead_id: 77, source_session_id: SESSION, promoted_intake_id: null, promote_attempts: 0 });
    expect(rows[0].answers).toEqual({ fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', process: 'We retype every bid.', hoursPerWeek: 9, peopleCount: 40 });
    expect(await EnterpriseIntake.count()).toBe(0);
    expect(lists).toBe(0);
  });

  it('an email that already has an intake gets no draft (the real lookup)', async () => {
    await createIntake(COMPLETE);
    expect(await draft.createDraftAtClaim(INPUT, deps())).toBe('has_intake');
    expect(((await sequelize.query('SELECT COUNT(*)::int AS c FROM enterprise_intake_drafts'))[0] as Array<{ c: number }>)[0].c).toBe(0);
  });

  it('promotion creates exactly one intake; five simultaneous promotions still make one intake and one list', async () => {
    const id = await newDraft();
    const results = await Promise.all(Array.from({ length: 5 }, () => draft.promoteDraft(id, 'c', deps())));
    expect(results.filter((r) => r.outcome === 'promoted')).toHaveLength(1);
    expect(results.filter((r) => r.outcome === 'in_progress')).toHaveLength(4);
    expect(await EnterpriseIntake.count()).toBe(1);
    expect(lists).toBe(1);
    expect(await draftRow(id)).toMatchObject({ promoting_at: null, promote_attempts: 1 });
  });

  it('create fails after the claim: no intake, the claim released, the next attempt succeeds', async () => {
    const id = await newDraft();
    const failing = deps({ createIntake: async () => { throw Object.assign(new Error('bc down'), { name: 'UpstreamUnavailable' }); } });
    expect(await draft.promoteDraft(id, 'c', failing)).toEqual({ outcome: 'failed' });
    expect(await draftRow(id)).toMatchObject({ promoting_at: null, promoted_intake_id: null, promote_attempts: 1 });
    expect(await EnterpriseIntake.count()).toBe(0);
    expect((await draft.promoteDraft(id, 'c', deps())).outcome).toBe('promoted');
    expect(await EnterpriseIntake.count()).toBe(1);
  });

  it('create succeeded but recording failed: the next attempt links the existing intake by email, no second', async () => {
    const id = await newDraft();
    const breakRecord = deps({ store: { ...wiring.defaultDraftDeps.store, record: async () => { throw new Error('connection reset'); } } });
    expect(await draft.promoteDraft(id, 'c', breakRecord)).toEqual({ outcome: 'failed' });
    expect(await EnterpriseIntake.count()).toBe(1);
    const again = await draft.promoteDraft(id, 'c', deps());
    expect(again.outcome).toBe('linked');
    expect(await EnterpriseIntake.count()).toBe(1);
    expect(lists).toBe(1);
  });

  it('a claim 5 minutes old is refused; one 11 minutes old (a timed-out create) may be retaken', async () => {
    const fresh = await newDraft(COMPLETE, { at: new Date(Date.now() - 5 * 60_000), tries: 1 });
    expect(await draft.promoteDraft(fresh, 'c', deps())).toEqual({ outcome: 'in_progress' });
    const stale = await newDraft({ ...COMPLETE, email: 'lee@example.com' }, { at: new Date(Date.now() - 11 * 60_000), tries: 1 });
    expect((await draft.promoteDraft(stale, 'c', deps())).outcome).toBe('promoted');
    expect(await draftRow(stale)).toMatchObject({ promote_attempts: 2, promoting_at: null });
  });

  it('a draft already at 3 attempts is capped and creates nothing', async () => {
    const id = await newDraft(COMPLETE, { tries: 3 });
    expect(await draft.promoteDraft(id, 'c', deps())).toEqual({ outcome: 'capped' });
    expect(await EnterpriseIntake.count()).toBe(0);
  });

  it('SC9.2 the client-site save: one step merges into the stored answers, twice leaves one state, refused once sent', async () => {
    const { sequelizeDraftPortalStore: portal } = await import('../intakeDraftPortalStore');
    const id = await newDraft({ fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', process: 'Estimates' });
    const enrollment = String((await draftRow(id)).enrollment_id);
    expect(await portal.saveSlice(id, { phone: '214-555-0100', callConsent: false, consentContact: true })).toBe(true);
    const once = await portal.findByEnrollment(enrollment);
    expect(once!.answers).toEqual({ ...COMPLETE, callConsent: false });
    expect(await portal.saveSlice(id, { phone: '214-555-0100', callConsent: false, consentContact: true })).toBe(true);
    expect((await portal.findByEnrollment(enrollment))!.answers).toEqual(once!.answers);
    expect(await draft.promoteDraft(id, 'corr-sc92-int-01', deps())).toMatchObject({ outcome: 'promoted' });
    expect(await portal.saveSlice(id, { process: 'Changed after sending' })).toBe(false);
    expect((await portal.findByEnrollment(enrollment))!.answers.process).toBe('Estimates');
    expect(await portal.findByEnrollment('e9999999-0000-4000-8000-000000000999')).toBeNull();
  });
});
