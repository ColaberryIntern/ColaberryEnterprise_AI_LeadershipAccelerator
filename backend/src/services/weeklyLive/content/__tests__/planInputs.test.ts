import {
  askProblem, estimateUnits, gatherPlanInputs, MAX_STORY_ASKS, MAX_TRENDS, UNITS_PER_SEARCH, WORST_CASE_UNITS,
  type StoryAsk, type TrendAsk,
} from '../planInputs';

const CHANNEL_SAFE = 'UCxxxxxxxxxxxxxxxxxxxxxx';

const trend = (topic: string, queries = 2): TrendAsk => ({
  topic,
  names: [topic],
  likeOursQueries: Array.from({ length: queries }, (_, i) => `${topic} parody ${i}`),
});

// label is typed, not inferred from the default: `label = kind` would narrow it to StoryKind and
// every test that names a real story ('nvidia') would stop compiling under tsconfig.test.json.
const story = (kind: StoryAsk['kind'], label: string = kind): StoryAsk => ({ kind, label, query: label, names: [label] });

/**
 * A YouTube fake that answers both calls searchByViews makes. `fail` names the queries that throw, so a
 * single check can fail while the others report.
 */
function api(opts: { views?: number; fail?: (q: string) => Error | null } = {}) {
  const calls: string[] = [];
  let lastQuery = '';
  const get = async (path: string, params: Record<string, string>) => {
    calls.push(path);
    if (path === 'search') {
      lastQuery = params.q;
      const boom = opts.fail?.(params.q);
      if (boom) throw boom;
      return { items: [{ id: { videoId: 'vid00000001' } }] };
    }
    return {
      items: [{
        id: 'vid00000001',
        snippet: {
          title: `${lastQuery} explained`,
          channelTitle: 'Someone Else',
          publishedAt: new Date(Date.parse('2026-12-10T00:00:00Z') - 86_400_000).toISOString(),
          description: 'a video',
        },
        statistics: { viewCount: String(opts.views ?? 5_000_000) },
      }],
    };
  };
  return { get: get as never, calls, channelId: CHANNEL_SAFE };
}

const NOW = Date.parse('2026-12-10T00:00:00Z');

describe('estimateUnits', () => {
  it('costs one search for the trend plus one per joke query, and one per story', () => {
    // 1 + 2 searches for the trend, 1 for the story = 4 searches.
    expect(estimateUnits({ trends: [trend('gta 6', 2)], stories: [story('revolutionary')] })).toBe(4 * UNITS_PER_SEARCH);
  });

  it('counts an empty ask as nothing', () => {
    expect(estimateUnits({})).toBe(0);
  });

  it('never counts more than three joke queries, because the check does not run more', () => {
    expect(estimateUnits({ trends: [trend('x', 9)] })).toBe(4 * UNITS_PER_SEARCH);
  });
});

describe('askProblem', () => {
  it('passes a reasonable ask', () => {
    expect(askProblem({ trends: [trend('gta 6')], stories: [story('exciting')] })).toBeNull();
  });

  it('refuses an empty ask rather than returning empty inputs', () => {
    expect(askProblem({})).toMatch(/nothing to check/);
  });

  it('refuses more trends than the mix can use', () => {
    const many = Array.from({ length: MAX_TRENDS + 1 }, (_, i) => trend(`t${i}`));
    expect(askProblem({ trends: many })).toMatch(/too many trends/);
  });

  it('refuses more stories than there are kinds, by the COUNT, not by the duplicate it must contain', () => {
    const many = Array.from({ length: MAX_STORY_ASKS + 1 }, (_, i) => story('informational', `s${i}`));
    expect(askProblem({ stories: many })).toMatch(/too many stories/);
  });

  it('refuses two stories of the same kind, so neither is silently dropped', () => {
    expect(askProblem({ stories: [story('exciting', 'one'), story('exciting', 'two')] })).toMatch(/both exciting/);
  });

  it('allows the most expensive ask the caps permit, because the caps ARE the quota guard', () => {
    const biggest = {
      trends: Array.from({ length: MAX_TRENDS }, (_, i) => trend(`t${i}`, 3)),
      stories: (['revolutionary', 'informational', 'exciting', 'entertaining'] as const).map((k) => story(k, k)),
    };
    expect(askProblem(biggest)).toBeNull();
    expect(estimateUnits(biggest)).toBe(WORST_CASE_UNITS);
  });

  it('the worst case the caps allow stays well inside the shared daily quota', () => {
    // The key is 10,000 units a day and other jobs share it. If a cap is raised past this, the raise
    // has to be a decision rather than an accident, so the number is pinned here.
    expect(WORST_CASE_UNITS).toBe(2020);
    expect(WORST_CASE_UNITS).toBeLessThan(10_000 / 4);
  });
});

describe('gatherPlanInputs', () => {
  it('turns a trend ask into a candidate the plan can take', async () => {
    const { get } = api();
    const out = await gatherPlanInputs({ trends: [trend('gta 6')] }, get, NOW);
    expect(out.trends).toHaveLength(1);
    expect(out.trends[0].label).toBe('gta 6');
    expect(typeof out.trends[0].buzz.pass).toBe('boolean');
    expect(out.complete).toBe(true);
    expect(out.checked).toBe(1);
  });

  it('keys stories by kind, so the plan can ask for the kind it needs', async () => {
    const { get } = api();
    const out = await gatherPlanInputs({ stories: [story('revolutionary', 'nvidia'), story('entertaining', 'robot dog')] }, get, NOW);
    expect(Object.keys(out.stories).sort()).toEqual(['entertaining', 'revolutionary']);
    expect(out.stories.revolutionary?.label).toBe('nvidia');
    expect(out.complete).toBe(true);
  });

  it('reports the quota it spent', async () => {
    const { get } = api();
    const out = await gatherPlanInputs({ trends: [trend('gta 6', 2)], stories: [story('exciting')] }, get, NOW);
    expect(out.units).toBe(4 * UNITS_PER_SEARCH);
  });

  it('one failed check costs one item, and the rest still report', async () => {
    const { get } = api({ fail: (q) => (q.startsWith('bad') ? Object.assign(new Error('over quota'), { name: 'RateLimitError' }) : null) });
    const out = await gatherPlanInputs({ trends: [trend('good', 0), trend('bad', 0)] }, get, NOW);
    expect(out.trends.map((t) => t.label)).toEqual(['good']);
    expect(out.failures).toEqual([{ what: 'bad', kind: 'trend', errorClass: 'RateLimitError' }]);
    expect(out.checked).toBe(1);
  });

  it('says it is INCOMPLETE when a check failed, so an absent trend is not read as a trend that did not pass', async () => {
    const { get } = api({ fail: () => Object.assign(new Error('nope'), { name: 'TimeoutError' }) });
    const out = await gatherPlanInputs({ trends: [trend('gta 6', 0)] }, get, NOW);
    expect(out.trends).toEqual([]);
    expect(out.complete).toBe(false);
    expect(out.failures[0].errorClass).toBe('TimeoutError');
  });

  it('counts the quota a failed check already spent', async () => {
    const { get } = api({ fail: () => Object.assign(new Error('nope'), { name: 'TimeoutError' }) });
    const out = await gatherPlanInputs({ trends: [trend('gta 6', 2)] }, get, NOW);
    expect(out.units).toBe(3 * UNITS_PER_SEARCH);
  });

  it('a failed story leaves the others in place and names the one that failed', async () => {
    const { get } = api({ fail: (q) => (q === 'two' ? Object.assign(new Error('x'), { name: 'ContractViolation' }) : null) });
    const out = await gatherPlanInputs({ stories: [story('exciting', 'one'), story('informational', 'two')] }, get, NOW);
    expect(Object.keys(out.stories)).toEqual(['exciting']);
    expect(out.failures).toEqual([{ what: 'two', kind: 'story', errorClass: 'ContractViolation' }]);
    expect(out.complete).toBe(false);
  });

  it('refuses an empty ask instead of returning empty inputs that look like a finished check', async () => {
    await expect(gatherPlanInputs({})).rejects.toMatchObject({ name: 'ValidationError' });
  });

  it('refuses a duplicate kind before spending any quota', async () => {
    const { get, calls } = api();
    await expect(gatherPlanInputs({ stories: [story('exciting', 'a'), story('exciting', 'b')] }, get, NOW))
      .rejects.toMatchObject({ name: 'ValidationError' });
    expect(calls).toEqual([]);
  });

  it('refuses an ask past the trend cap before spending any quota', async () => {
    const { get, calls } = api();
    const ask = { trends: Array.from({ length: MAX_TRENDS + 1 }, (_, i) => trend(`t${i}`, 1)) };
    await expect(gatherPlanInputs(ask, get, NOW)).rejects.toMatchObject({ name: 'ValidationError' });
    expect(calls).toEqual([]);
  });
});
