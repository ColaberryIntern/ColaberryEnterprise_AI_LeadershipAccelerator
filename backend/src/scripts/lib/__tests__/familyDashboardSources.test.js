// The "Data sources live: N / M" badge and the camera-roll listing behind the photo source.
// 2026-11-30: the badge read "5 / 6" on a perfect morning (a 'planned' placeholder counted toward
// M). Graph rejected its own paging token on 11-25, 11-27 and 12-01, the last one after `$orderby`
// was removed, so ordering is not the cause. The cause is unknown; these tests cover the safeguard.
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

  const BAD_TOKEN = 'GET https://graph/children -> 400: {"error":{"code":"invalidRequest","message":"Invalid paging token: failed to parse integer value from token."}}';
  const SECRET = Buffer.from('Paged=TRUE&p_FileLeafRef=20260101_private.jpg&p_ID=1').toString('base64');
  const NEXT = `https://graph/children?$skiptoken=${encodeURIComponent(SECRET)}`;
  let errorLog;
  beforeEach(() => {
    errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  test('asks for 1,000 at a time, so a roll that fits in one page needs no paging token', async () => {
    const urls = [];
    await F.listCameraRoll('t', async (u) => { urls.push(u); return { value: [] }; });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('$top=1000&');
  });

  test('a rejected token restarts from page one and drops the partial listing (no duplicates)', async () => {
    const urls = [];
    const waits = [];
    const out = await F.listCameraRoll('t', async (u) => {
      urls.push(u);
      if (u !== NEXT) return { value: [item('a', '2026-11-01')], '@odata.nextLink': NEXT };
      if (urls.length === 2) throw new Error(BAD_TOKEN);
      return { value: [item('b', '2026-11-02')] };
    }, async (ms) => { waits.push(ms); });
    expect(out.map((i) => i.id)).toEqual(['b', 'a']);
    expect(urls).toEqual([urls[0], NEXT, urls[0], NEXT]);
    expect(waits).toEqual([5000]);
  });

  test('gives up after three rejected tokens, waiting 5s then 10s', async () => {
    const waits = [];
    let calls = 0;
    await expect(F.listCameraRoll('t', async (u) => {
      calls += 1;
      if (u === NEXT) throw new Error(BAD_TOKEN);
      return { value: [], '@odata.nextLink': NEXT };
    }, async (ms) => { waits.push(ms); })).rejects.toThrow('Invalid paging token');
    expect(calls).toBe(6);
    expect(waits).toEqual([5000, 10000]);
  });

  test('any other error is not retried', async () => {
    let calls = 0;
    const sleep = jest.fn();
    await expect(F.listCameraRoll('t', async () => { calls += 1; throw new Error('GET x -> 400: bad select'); }, sleep)).rejects.toThrow('bad select');
    expect(calls).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  test('a failed page logs its number and token shape, never the token or the file name inside it', async () => {
    await expect(F.listCameraRoll('access-secret', async (u) => {
      if (u === NEXT) throw new Error(BAD_TOKEN);
      return { value: [item('a', '2026-11-01')], '@odata.nextLink': NEXT };
    }, async () => {})).rejects.toThrow();
    const line = errorLog.mock.calls[0][0];
    expect(JSON.parse(line)).toMatchObject({ error_class: 'InvalidPagingToken', context: { attempt: 1, page: 2, itemsSoFar: 1 } });
    expect(JSON.parse(line).context.pagingToken).toMatch(/^encoded Paged=TRUE/);
    expect(line).not.toContain(SECRET);
    expect(line).not.toContain('private.jpg');
    expect(line).not.toContain('access-secret');
  });

  test('token shapes: none, integer, other and an unparseable link', () => {
    expect(F.pagingTokenShape('https://graph/x?$top=1000')).toBe('none');
    expect(F.pagingTokenShape('https://graph/x?$skipToken=200')).toBe('integer (3 chars)');
    expect(F.pagingTokenShape('https://graph/x?$skiptoken=zz-9')).toBe('other (4 chars)');
    expect(F.pagingTokenShape('not a link')).toBe('unparseable link');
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
