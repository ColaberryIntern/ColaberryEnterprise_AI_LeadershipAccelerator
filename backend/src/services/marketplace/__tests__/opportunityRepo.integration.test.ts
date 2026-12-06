/**
 * MK1.2 against a REAL Postgres: the schema runs twice cleanly, a double upsert leaves one row and keeps the status,
 * and a transition writes exactly one event atomically. A mock cannot prove ON CONFLICT or FOR UPDATE behave; this can.
 *
 *   docker run --rm -d --name pg-marketplace -p 55471:5432 -e POSTGRES_PASSWORD=pw postgres:16-alpine
 *   DATABASE_URL=postgres://postgres:pw@localhost:55471/postgres npx jest -c jest.config.ts opportunityRepo.integration
 *   docker rm -f pg-marketplace
 *
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it inserts rows (deleted by id after).
 */
import { randomUUID } from 'crypto';

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[opportunityRepo.integration] SKIPPED: no DATABASE_URL. CI runs it in the integration tier.');
}

describeIfDb('marketplace store on a real database', () => {
  let sequelize: import('sequelize').Sequelize;
  let schema: typeof import('../../../db/ensureMarketplaceSchema');
  let repo: typeof import('../opportunityRepo');
  const created: string[] = [];
  const person = { kind: 'person' as const, email: 'approver@example.com' };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    schema = await import('../../../db/ensureMarketplaceSchema');
    repo = await import('../opportunityRepo');
  });

  afterAll(async () => {
    if (created.length) {
      await sequelize.query('DELETE FROM marketplace_opportunity_events WHERE opportunity_id = ANY($1::uuid[])', { bind: [created] });
      await sequelize.query('DELETE FROM marketplace_opportunities WHERE id = ANY($1::uuid[])', { bind: [created] });
    }
    await sequelize.close();
  });

  it('the schema runs twice and reports all tables present both times', async () => {
    await expect(schema.ensureMarketplaceSchema()).resolves.toBe(true);
    await expect(schema.ensureMarketplaceSchema()).resolves.toBe(true);
  });

  it('a double upsert leaves one row, refreshes proposals_count, and keeps the status', async () => {
    const jobId = `it-${randomUUID()}`;
    const first = await repo.upsertOpportunity({ source: 'manual', sourceJobId: jobId, title: 'First title', proposalsCount: 3, skills: ['llm'] });
    created.push(first.opportunity.id);
    expect(first.inserted).toBe(true);
    await repo.transitionOpportunity(first.opportunity.id, 'scored', { kind: 'system', name: 'scorer' });

    const second = await repo.upsertOpportunity({ source: 'manual', sourceJobId: jobId, title: 'Changed title', proposalsCount: 9 });
    expect(second.inserted).toBe(false);
    expect(second.opportunity.id).toBe(first.opportunity.id);
    expect(second.opportunity).toMatchObject({ title: 'First title', proposalsCount: 9, status: 'scored', skills: ['llm'] });

    const third = await repo.upsertOpportunity({ source: 'manual', sourceJobId: jobId, title: 'x' }); // no count: keep 9
    expect(third.opportunity.proposalsCount).toBe(9);

    const [rows] = await sequelize.query('SELECT count(*)::int AS n FROM marketplace_opportunities WHERE source = $1 AND source_job_id = $2', { bind: ['manual', jobId] });
    expect((rows as Array<{ n: number }>)[0].n).toBe(1);
  });

  it('a transition writes exactly one event; repeating it writes none; an illegal one writes none', async () => {
    const { opportunity } = await repo.upsertOpportunity({ source: 'manual', sourceJobId: `it-${randomUUID()}`, title: 'T' });
    created.push(opportunity.id);
    await repo.transitionOpportunity(opportunity.id, 'scored', { kind: 'system', name: 'scorer' });
    await repo.transitionOpportunity(opportunity.id, 'opened', person, 'go');
    await repo.transitionOpportunity(opportunity.id, 'opened', person, 'go again');
    await expect(repo.transitionOpportunity(opportunity.id, 'submitted', { kind: 'system', name: 'drafter' })).rejects.toThrow('only a person');

    const [events] = await sequelize.query(
      'SELECT from_status, to_status, actor_kind, actor FROM marketplace_opportunity_events WHERE opportunity_id = $1 ORDER BY created_at',
      { bind: [opportunity.id] },
    );
    expect(events).toEqual([
      { from_status: 'new', to_status: 'scored', actor_kind: 'system', actor: 'scorer' },
      { from_status: 'scored', to_status: 'opened', actor_kind: 'person', actor: 'approver@example.com' },
    ]);
    expect((await repo.getOpportunity(opportunity.id))?.status).toBe('opened');
  });

  it('MK1.3: the same paste twice stores one row, attributed to the person', async () => {
    const { intakePaste } = await import('../pasteIntake');
    const text = `Integration paste ${randomUUID()}\nBudget: 1,000\nSkills: Python, LLM`;
    const a = await intakePaste({ text }, 'Approver@Example.com');
    created.push(a.opportunity.id);
    const b = await intakePaste({ text: `${text}\n` }, 'approver@example.com');
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(false);
    expect(b.opportunity.id).toBe(a.opportunity.id);
    expect(a.opportunity).toMatchObject({ source: 'manual', status: 'new', pulledBy: 'approver@example.com', budgetMin: 1000, skills: ['Python', 'LLM'] });
  });

  it('MK1.5: saveScore twice leaves the same score and never moves the status', async () => {
    const { opportunity } = await repo.upsertOpportunity({ source: 'manual', sourceJobId: `it-${randomUUID()}`, title: 'S' });
    created.push(opportunity.id);
    const f = { score: 72, band: 'go', breakdown: [{ factor: 'budget', points: 20, max: 20, reason: 'r' }], matchedServiceIds: [], matchedCaseStudyIds: [] };
    await repo.saveScore(opportunity.id, f);
    await repo.saveScore(opportunity.id, f);
    const got = await repo.getOpportunity(opportunity.id);
    expect(got).toMatchObject({ score: 72, band: 'go', status: 'new', scoreBreakdown: f.breakdown });
    await expect(repo.saveScore(randomUUID(), f)).rejects.toThrow('not found');
  });

  it('a rework loop is legal and each pass gets its own unique key (spec 3.2)', async () => {
    const { opportunity } = await repo.upsertOpportunity({ source: 'manual', sourceJobId: `it-${randomUUID()}`, title: 'R' });
    created.push(opportunity.id);
    const drafter = { kind: 'system' as const, name: 'drafter' };
    await repo.transitionOpportunity(opportunity.id, 'scored', { kind: 'system', name: 'scorer' });
    await repo.transitionOpportunity(opportunity.id, 'opened', person);
    for (const to of ['drafting', 'draft_ready', 'drafting', 'draft_ready']) await repo.transitionOpportunity(opportunity.id, to, drafter);
    const [rows] = await sequelize.query(
      "SELECT transition_key FROM marketplace_opportunity_events WHERE opportunity_id = $1 AND to_status = 'draft_ready' ORDER BY created_at",
      { bind: [opportunity.id] },
    );
    expect((rows as Array<{ transition_key: string }>).map((r) => r.transition_key)).toEqual(['drafting->draft_ready#1', 'drafting->draft_ready#2']);
  });

  describe('MK1.4 retention: job text deleted 24 hours after it arrived', () => {
    const H = 3_600_000;
    const job = (id: string, extra: Record<string, unknown> = {}) => ({
      source: 'upwork' as const, sourceJobId: id, title: `Fake ${id}`, description: 'fake job text', skills: ['llm'],
      client: { country: 'US' }, budgetMin: 5000, budgetMax: 5000, proposalsCount: 4, raw: { fake: true }, ...extra,
    });
    const rawRow = async (id: string) => ((await sequelize.query('SELECT * FROM marketplace_opportunities WHERE id = $1', { bind: [id] }))[0] as Array<Record<string, any>>)[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
    const age = (id: string, ms: number) => sequelize.query('UPDATE marketplace_opportunities SET content_fetched_at = now() - make_interval(secs => $2) WHERE id = $1', { bind: [id, ms / 1000] });

    it('purges exactly-24 h and older rows, keeps 23 h 59 m, expires the never-scored one, and is idempotent; a re-paste restores', async () => {
      const { purgeExpiredContent } = await import('../contentRetention');
      const ids = { old: `it-${randomUUID()}`, edge: `it-${randomUUID()}`, live: `it-${randomUUID()}` };
      const old = (await repo.upsertOpportunity(job(ids.old))).opportunity;
      const edge = (await repo.upsertOpportunity(job(ids.edge))).opportunity;
      const live = (await repo.upsertOpportunity(job(ids.live))).opportunity;
      created.push(old.id, edge.id, live.id);
      await repo.transitionOpportunity(edge.id, 'scored', { kind: 'system', name: 'scorer' });
      await age(old.id, 25 * H); await age(edge.id, 24 * H + 1000); await age(live.id, 24 * H - 60_000);

      expect((await repo.getOpportunity(old.id))?.contentExpired).toBe(true); // masked on read before any purge
      await purgeExpiredContent(new Date());
      const [o, e, l] = [await rawRow(old.id), await rawRow(edge.id), await rawRow(live.id)];
      expect(o).toMatchObject({ title: `Upwork job ${ids.old}`, description: null, raw: null, client: null, skills: [], budget_min: null, proposals_count: null, posted_at: null, status: 'expired' });
      expect(e).toMatchObject({ description: null, status: 'scored' });
      expect(l).toMatchObject({ description: 'fake job text', content_purged_at: null, status: 'new' });

      const snapshot = JSON.stringify([await rawRow(old.id), await rawRow(edge.id), await rawRow(live.id)]);
      await purgeExpiredContent(new Date());
      expect(JSON.stringify([await rawRow(old.id), await rawRow(edge.id), await rawRow(live.id)])).toBe(snapshot);

      await repo.upsertOpportunity(job(ids.edge, { title: 'Pasted again' }));
      expect(await rawRow(edge.id)).toMatchObject({ title: 'Pasted again', description: 'fake job text', content_purged_at: null, status: 'scored' });
      await repo.upsertOpportunity(job(ids.live, { title: 'CHANGED', proposalsCount: 11 }));
      expect(await rawRow(live.id)).toMatchObject({ title: `Fake ${ids.live}`, proposals_count: 11 });
    });
  });
});
