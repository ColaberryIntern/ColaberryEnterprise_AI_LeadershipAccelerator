/** Release 5, W3: the planner's "what's working" order. No rank is today's plan, exactly; a rank reorders within a fit class. */
import weeklySlots from '../seedData/weekly_slots.json';
import noRank from './fixtures/plannerNoRank.json';
import { RANK_FIELDS, RANK_NOW, rankInput } from './fixtures/rankWorld';
import { memoryPlan } from './fixtures/planFakes';
import { pickIdea, planWeek, type PlanIdea, type PlanRank } from '../planner';
import { defaultRank, runBrandPlanner } from '../plannerJob';
import type { ProgramView } from '../programStore';
import { exploreKeys, rankFrom, rankWeekFor, whatsWorkingEnabled, WHATS_WORKING_FLAG } from '../whatsWorkingRank';
import type { Evaluation, Group } from '../whatsWorking';

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const EXPLORE = new Set(exploreKeys(weeklySlots.slots));
const rank = (medians: Record<string, number> = {}, counts: Record<string, number> = {}, explore: ReadonlySet<string> = new Set()): PlanRank => ({
  groupMedian: (p, s) => medians[`${p}|${s}`] ?? null,
  windowCount: (p, s) => counts[`${p}|${s}`] ?? 0,
  explore,
});
const idea = (id: string, over: Partial<PlanIdea> = {}): PlanIdea => ({ id, source: 'typed', source_ref: null, pillar: 'pov', created_at: new Date('2026-12-01T12:00:00Z'), ...over });
const slot = (day: string, key: string) => rankInput().grid.find((g) => g.day === day && g.slot_key === key)!;
const pickOf = (plan: ReturnType<typeof planWeek>, key: string) => plan.decisions.find((d) => d.key === key)?.idea_id;

describe('no rank', () => {
  it('is deep-equal to the plan recorded from the code before W3', () => {
    expect(json(planWeek(rankInput()))).toEqual(noRank);
  });

  it('a rank with nothing to rank by and no explore slots gives the same plan', () => {
    expect(json(planWeek(rankInput({ rank: rank() })))).toEqual(noRank);
  });
});

describe('within a fit class', () => {
  const wedAm = slot('wed', 'am'); // pov pillar, Ali's captures
  const voice = idea('voice-pov', { source: 'voice', created_at: new Date('2026-12-03T12:00:00Z') });
  const typed = idea('typed-pov', { source: 'typed', created_at: new Date('2026-12-04T12:00:00Z') });
  const loose = idea('voice-loose', { source: 'voice', pillar: null, created_at: new Date('2026-11-01T12:00:00Z') });

  it('exact beats loose even when the loose idea\'s group scores higher', () => {
    expect(pickIdea([loose, typed], null, wedAm, rank({ 'pov|voice': 100, 'pov|typed': 1 }))?.id).toBe('typed-pov');
  });

  it('the higher group median goes first; a scored group goes before an unscored one', () => {
    expect(pickIdea([voice, typed], null, wedAm)?.id).toBe('voice-pov'); // today: oldest capture first
    expect(pickIdea([voice, typed], null, wedAm, rank({ 'pov|typed': 50, 'pov|voice': 10 }))?.id).toBe('typed-pov');
    expect(pickIdea([voice, typed], null, wedAm, rank({ 'pov|typed': 5 }))?.id).toBe('typed-pov');
  });

  it('equal medians and unscored groups keep today\'s order', () => {
    expect(pickIdea([voice, typed], null, wedAm, rank({ 'pov|typed': 7, 'pov|voice': 7 }))?.id).toBe('voice-pov');
    expect(pickIdea([voice, typed], null, wedAm, rank())?.id).toBe('voice-pov');
  });

  it('nothing that fits is still nothing', () => {
    expect(pickIdea([idea('x', { pillar: 'news' })], null, wedAm, rank({ 'pov|typed': 9 }))).toBeUndefined();
  });
});

describe('explore slots', () => {
  it('are positions 4, 8 and 12 of the seeded grid: tue.pm, thu.pm, sat.pm', () => {
    expect([...EXPLORE]).toEqual(['tue.pm', 'thu.pm', 'sat.pm']);
    expect(exploreKeys(weeklySlots.slots.slice(0, 9))).toEqual(['tue.pm', 'thu.pm']);
  });

  it('take the idea from the group with the fewest window posts; other slots ignore the counts', () => {
    const counts = { 'news|backlog': 3, 'news|voice': 1, 'news|typed': 0, 'proof_offer|backlog': 9, 'proof_offer|typed': 0 };
    const plan = planWeek(rankInput({ rank: rank({}, counts, EXPLORE) }));
    expect(pickOf(plan, '2026-12-24/pm')).toBe('i-typed-loose-a'); // thu.pm: today i-backlog-a
    expect(pickOf(plan, '2026-12-25/pm')).toBe('i-backlog-a'); // fri.pm is not an explore slot: today's order (backlog-a freed by thu.pm)
    expect(pickOf(plan, '2026-12-26/pm')).toBe('i-typed-teardown-old'); // sat.pm: same group, so the oldest
  });

  it('ties go to the oldest idea, then the id', () => {
    const satPm = slot('sat', 'pm');
    const a = idea('b-id', { pillar: 'teardown', created_at: new Date('2026-12-02T00:00:00Z') });
    const b = idea('a-id', { pillar: 'teardown', created_at: new Date('2026-12-02T00:00:00Z') });
    const c = idea('older', { pillar: 'teardown', source: 'voice', created_at: new Date('2026-12-01T00:00:00Z') });
    expect(pickIdea([a, b], 'series.the_split|series.still_by_hand', satPm, rank({}, {}, EXPLORE))?.id).toBe('a-id');
    expect(pickIdea([a, b, c], 'series.the_split|series.still_by_hand', satPm, rank({}, {}, EXPLORE))?.id).toBe('older');
  });
});

describe('a ranked plan', () => {
  const ranked = () => rankInput({ rank: rank({ 'pov|typed': 40, 'teardown|typed': 2 }, { 'news|typed': 0, 'news|backlog': 5 }, EXPLORE) });

  it('is the same for the same inputs, every time', () => {
    expect(json(planWeek(ranked()))).toEqual(json(planWeek(ranked())));
  });

  it('never touches a kept, approved or past slot', () => {
    const plan = planWeek(ranked());
    const old = (noRank as { decisions: Array<{ key: string; action: string }> }).decisions;
    for (const d of plan.decisions.filter((x) => x.action === 'keep')) expect(json(d)).toEqual(old.find((o) => o.key === d.key));
    expect(plan.decisions.filter((d) => d.action === 'keep').map((d) => d.existing?.id)).toEqual(['kept-approved', 'kept-drafted']);
    const noneKept = planWeek(rankInput({ existing: [], rank: rank({ 'teardown|typed': 99 }, {}, EXPLORE) }));
    expect(noneKept.decisions[0]).toMatchObject({ key: '2026-12-21/am', action: 'past', idea_id: null });
  });
});

describe('rankFrom and the switch', () => {
  const group = (value: string, median: number, verdict: Group['verdict'], n: number): Group =>
    ({ dimension: 'pillar_source', value, median, verdict, posts: { n, rows: [] } });
  const e = { groups: [group('pov|typed', 30, 'beats', 6), group('pov|voice', 2, 'trails', 5), group('build|typed', 10, 'level', 7), { ...group('pov', 99, 'beats', 9), dimension: 'pillar' }] } as unknown as Evaluation;

  it('only a beating (pillar, source) group gives a median; counts come from every such group', () => {
    const r = rankFrom(e, weeklySlots.slots);
    expect([r.groupMedian('pov', 'typed'), r.groupMedian('pov', 'voice'), r.groupMedian('build', 'typed'), r.groupMedian('news', 'typed')]).toEqual([30, null, null, null]);
    expect([r.windowCount('pov', 'voice'), r.windowCount('build', 'typed'), r.windowCount('news', 'typed')]).toEqual([5, 7, 0]);
    expect([...r.explore]).toEqual(['tue.pm', 'thu.pm', 'sat.pm']);
  });

  it('scores the latest week that ended before the run day', () => {
    expect(rankWeekFor('2026-12-25')).toBe('2026-12-14'); // Friday run
    expect(rankWeekFor('2026-12-21')).toBe('2026-12-14'); // Monday: last week just ended
    expect(rankWeekFor('2026-12-27')).toBe('2026-12-14'); // Sunday: this week has not ended
  });

  it('is ON only for exactly "true", and OFF gives no rank without reading anything', async () => {
    expect([whatsWorkingEnabled({ [WHATS_WORKING_FLAG]: 'true' }), whatsWorkingEnabled({ [WHATS_WORKING_FLAG]: 'TRUE' }), whatsWorkingEnabled({})]).toEqual([true, false, false]);
    const was = process.env[WHATS_WORKING_FLAG];
    delete process.env[WHATS_WORKING_FLAG];
    try {
      expect(await defaultRank({ brand_id: 'b', fields: RANK_FIELDS } as unknown as ProgramView, '2026-12-25')).toBeNull();
    } finally { if (was !== undefined) process.env[WHATS_WORKING_FLAG] = was; }
  });
});

describe('plannerJob', () => {
  const program = { id: 'p', tenant_id: 't', brand_id: 'b0000000-0000-4000-8000-000000000001', updated_at: '', fields: { ...RANK_FIELDS, enabled: true } } as unknown as ProgramView;
  let lines: string[];
  beforeEach(() => {
    lines = [];
    jest.spyOn(console, 'log').mockImplementation((l: string) => { lines.push(l); });
    jest.spyOn(console, 'error').mockImplementation((l: string) => { lines.push(l); });
  });
  afterEach(() => jest.restoreAllMocks());
  const run = async (rankDep?: () => Promise<PlanRank | null>) => {
    const w = memoryPlan(async () => [...rankInput().ideas], () => RANK_NOW);
    const deps = { ...w.deps([program]), ...(rankDep ? { rank: rankDep } : {}) };
    await runBrandPlanner('daily', deps);
    return w.rows.map((r) => [r.local_date, r.slot_key, r.idea_item_id]);
  };
  const events = () => lines.map((l) => JSON.parse(l) as { event: string; error_class?: string; context: Record<string, unknown> });

  it('a rank that fails to build is logged with its class, and the brand is planned with no rank', async () => {
    const plain = await run();
    const failed = await run(async () => { throw Object.assign(new Error('db down'), { name: 'UpstreamUnavailable' }); });
    expect(failed).toEqual(plain);
    expect(events().find((e) => e.event === 'brand_whats_working_failed')).toMatchObject({ error_class: 'UpstreamUnavailable' });
  });

  it('a rank is built once per run and logged with its explore slots; null means no rank', async () => {
    const build = jest.fn(async () => rank({}, { 'news|typed': 0, 'news|backlog': 5 }, EXPLORE));
    const ranked = await run(build);
    expect(build).toHaveBeenCalledTimes(1);
    expect(events().find((e) => e.event === 'brand_whats_working_rank')?.context.explore).toEqual(['tue.pm', 'thu.pm', 'sat.pm']);
    expect(ranked.find(([d, k]) => d === '2026-12-24' && k === 'pm')?.[2]).toBe('i-typed-loose-a');
    lines = [];
    expect(await run(async () => null)).toEqual(await run());
    expect(events().some((e) => e.event === 'brand_whats_working_rank')).toBe(false);
  });
});
