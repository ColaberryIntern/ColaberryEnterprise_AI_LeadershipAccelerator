// The "Data sources live: N / M" badge and the camera-roll listing behind the photo source.
// 2026-11-30: the badge read "5 / 6" on a perfect morning (a 'planned' placeholder counted toward
// M), and the photo feed died on 11-25 and 11-27 on a Graph paging token that `$orderby` produced.
const { countSources } = require('../familyDashboardData');
const F = require('../familyPhotoFeed');

describe('countSources', () => {
  test('a planned (not yet wired) source is left out of the total', () => {
    const s = [{ status: 'live' }, { status: 'live' }, { status: 'planned' }];
    expect(countSources(s)).toEqual({ sourcesConnected: 2, sourcesTotal: 2 });
  });
  test('a broken source still counts against the total, so a real failure shows', () => {
    const s = [{ status: 'live' }, { status: 'broken' }, { status: 'planned' }];
    expect(countSources(s)).toEqual({ sourcesConnected: 1, sourcesTotal: 2 });
  });
  test('empty or missing list is 0 / 0, never a crash', () => {
    expect(countSources([])).toEqual({ sourcesConnected: 0, sourcesTotal: 0 });
    expect(countSources(undefined)).toEqual({ sourcesConnected: 0, sourcesTotal: 0 });
  });
  test('same input, same answer (pure)', () => {
    const s = [{ status: 'live' }, { status: 'planned' }];
    expect(countSources(s)).toEqual(countSources(s));
  });
});

describe('listCameraRoll', () => {
  const item = (id, m) => ({ id, lastModifiedDateTime: m });

  test('never asks Graph to order (the source of the bad paging token)', async () => {
    const urls = [];
    await F.listCameraRoll('t', async (u) => { urls.push(u); return { value: [] }; });
    expect(urls[0]).not.toMatch(/orderby/i);
  });

  test('follows every page and returns newest first', async () => {
    const pages = {
      first: { value: [item('a', '2026-11-01T00:00:00Z'), item('c', '2026-11-20T00:00:00Z')], '@odata.nextLink': 'page2' },
      page2: { value: [item('b', '2026-11-10T00:00:00Z')] },
    };
    const out = await F.listCameraRoll('t', async (u) => (u === 'page2' ? pages.page2 : pages.first));
    expect(out.map((i) => i.id)).toEqual(['c', 'b', 'a']);
  });

  test('stops at 20 pages even if Graph keeps handing back a nextLink', async () => {
    let calls = 0;
    await F.listCameraRoll('t', async () => { calls += 1; return { value: [], '@odata.nextLink': 'again' }; });
    expect(calls).toBe(20);
  });

  test('a Graph error still throws so the caller marks the source broken', async () => {
    await expect(F.listCameraRoll('t', async () => { throw new Error('GET x -> 503'); })).rejects.toThrow('503');
  });

  test('a page with no value array does not crash', async () => {
    expect(await F.listCameraRoll('t', async () => ({}))).toEqual([]);
  });
});
