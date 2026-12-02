import { runBuzzCheck, runStoryProof, searchByViews, MAX_LIKE_OURS_QUERIES } from '../buzzCheck';

/** The YouTube side of the buzz check, against a fake API: no network, no quota. */
const NOW = Date.parse('2026-12-02T16:00:00Z');
const day = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
type Row = [id: string, title: string, views: string | undefined, ageDays: number, description?: string];

function fakeApi(byQuery: Record<string, Row[]>) {
  const calls: { path: string; params: Record<string, string> }[] = [];
  const rows = new Map(Object.values(byQuery).flat().map((r) => [r[0], r]));
  const get = jest.fn(async (path: string, params: Record<string, string>) => {
    calls.push({ path, params });
    if (path === 'search') return { items: (byQuery[params.q] || []).map((r) => ({ id: { videoId: r[0] } })) };
    return { items: params.id.split(',').map((id) => { const r = rows.get(id) as Row; return { id, snippet: { title: r[1], channelTitle: 'ch', publishedAt: day(r[3]), description: r[4] }, statistics: r[2] === undefined ? {} : { viewCount: r[2] } }; }) };
  });
  return { get, calls };
}

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });

it('searches by views inside the window and reads stats; a hidden count is null, never 0', async () => {
  const { get, calls } = fakeApi({ 'gta 6': [['a', 'GTA 6 a', '200000', 1], ['b', 'GTA 6 b', undefined, 2]] });
  const out = await searchByViews('gta 6', 3, get, NOW);
  expect(calls[0].params).toMatchObject({ order: 'viewCount', publishedAfter: day(3), type: 'video' });
  expect(out.map((x) => [x.id, x.views, x.ageDays, x.url])).toEqual([['a', 200000, 1, 'https://www.youtube.com/watch?v=a'], ['b', null, 2, 'https://www.youtube.com/watch?v=b']]);
});

it('a search with no results costs no stats read', async () => {
  const { get, calls } = fakeApi({});
  expect(await searchByViews('nothing', 3, get, NOW)).toEqual([]);
  expect(calls.map((c) => c.path)).toEqual(['search']);
});

it('runs one topic search plus at most three joke searches, and passes GTA 6', async () => {
  const { get, calls } = fakeApi({
    'gta 6': [['t1', 'GTA 6 Hype', '6500000', 1], ['t2', 'GTA 6 NPCs', '6800000', 2], ['t3', 'Testing GTA 6', '11000000', 2]],
    'gta 6 skit': [['j1', 'GTA 6 Is "Too Realistic" 😭', '7647671', 11], ['j2', 'Sick when GTA VI launches #skit', '7944950', 12]],
    'gta 6 funny': [['j3', 'Types of people when GTA 6 comes out #comedy', '6455416', 13]],
  });
  const r = await runBuzzCheck({ topic: 'gta 6', names: ['gta 6', 'gta vi'], likeOursQueries: ['gta 6 skit', 'gta 6 funny', 'q3', 'q4'] }, get, NOW);
  expect(r).toMatchObject({ pass: true, topicName: 'gta 6', searches: 1 + MAX_LIKE_OURS_QUERIES, checkedAt: new Date(NOW).toISOString() });
  expect(calls.filter((c) => c.path === 'search')).toHaveLength(1 + MAX_LIKE_OURS_QUERIES);
  expect(calls.find((c) => c.params.q === 'gta 6 skit')?.params.publishedAfter).toBe(day(14));
});

it('is idempotent: the same readings give the same verdict', async () => {
  const api = fakeApi({ 'gta 6': [['t1', 'GTA 6 Hype', '6500000', 1]] });
  const req = { topic: 'gta 6', names: [], likeOursQueries: ['gta 6 skit'] };
  expect(await runBuzzCheck(req, api.get, NOW)).toEqual(await runBuzzCheck(req, api.get, NOW));
});

it('an unexpected reply shape is a failure, logged and rethrown, never "no videos"', async () => {
  const get = jest.fn().mockResolvedValue({ nope: true });
  await expect(runBuzzCheck({ topic: 'gta 6', names: [], likeOursQueries: ['x'] }, get, NOW)).rejects.toMatchObject({ name: 'ContractViolation' });
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining('"outcome":"failure"'));
});

it('YouTube unreachable: the error propagates', async () => {
  const get = jest.fn().mockRejectedValue(Object.assign(new Error('quota'), { name: 'RateLimitError' }));
  await expect(runStoryProof([{ label: 'Nvidia', query: 'jensen huang', names: [] }], get, NOW)).rejects.toThrow('quota');
});

it('story proof: one search per story over 14 days', async () => {
  const { get, calls } = fakeApi({ 'jensen huang nvidia': [['n1', 'Jensen Huang Returns to Nvidia', '4738901', 1]], 'robot ballet': [['b1', 'robots dance', '1700000', 4]] });
  const out = await runStoryProof([{ label: 'Nvidia', query: 'jensen huang nvidia', names: ['jensen huang'] }, { label: 'Ballet', query: 'robot ballet', names: ['ballet'] }], get, NOW);
  expect(out.map((s) => [s.label, s.pass, s.fresh])).toEqual([['Nvidia', true, true], ['Ballet', false, false]]);
  expect(calls.filter((c) => c.path === 'search').every((c) => c.params.publishedAfter === day(14))).toBe(true);
});
