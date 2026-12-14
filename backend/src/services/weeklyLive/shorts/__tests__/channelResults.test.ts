import { readChannelResults, readOurShorts, resultLines, roleBreakdown, runChannelResults, UNRECORDED, type Role, type ShortResult } from '../channelResults';
import { CAPTURED_SHORTS, CHANNEL_ID, READ_AT } from './fixtures/capturedChannel';

const short = (over: Partial<ShortResult> = {}): ShortResult => ({
  id: 'v1', url: 'https://www.youtube.com/shorts/v1', title: 'A Short', views: 100, ageDays: 1, seconds: 30, role: UNRECORDED, ...over,
});

const captured = (roleOf: (id: string) => Role | null = () => null): ShortResult[] => CAPTURED_SHORTS.map((s) => short({
  id: s.id, url: `https://www.youtube.com/shorts/${s.id}`, title: s.title, views: s.views, ageDays: s.ageDays,
  role: roleOf(s.id) ?? UNRECORDED,
}));

describe('roleBreakdown', () => {
  it('puts the newest Short first whatever order it was given in', () => {
    const b = roleBreakdown([short({ id: 'old', ageDays: 30 }), short({ id: 'new', ageDays: 1 })]);
    expect(b.shorts.map((s) => s.id)).toEqual(['new', 'old']);
  });

  it('takes the median across every Short with a readable count', () => {
    const b = roleBreakdown([short({ views: 10 }), short({ views: 20 }), short({ views: 90 })]);
    expect(b.channelMedian).toBe(20);
  });

  it('a hidden view count is left out of the median rather than counted as zero', () => {
    const b = roleBreakdown([short({ views: 10 }), short({ views: null }), short({ views: 90 })]);
    expect(b.channelMedian).toBe(50);
  });

  it('is null, not zero, when every count on the channel is hidden', () => {
    expect(roleBreakdown([short({ views: null }), short({ views: null })]).channelMedian).toBeNull();
  });

  it('groups by the role the plan recorded, strongest role first', () => {
    const b = roleBreakdown([
      short({ id: 'a', role: 'viral_parody', views: 10 }),
      short({ id: 'b', role: 'ai_news', views: 200 }),
      short({ id: 'c', role: 'ai_news', views: 100 }),
    ]);
    expect(b.rows.map((r) => [r.role, r.count, r.median])).toEqual([['ai_news', 2, 150], ['viral_parody', 1, 10]]);
  });

  it('names the best and worst Short in a role, so a number can be checked against a video', () => {
    const b = roleBreakdown([
      short({ id: 'low', role: 'ai_news', views: 12 }),
      short({ id: 'high', role: 'ai_news', views: 900 }),
      short({ id: 'mid', role: 'ai_news', views: 100 }),
    ]);
    expect(b.rows[0].best?.id).toBe('high');
    expect(b.rows[0].worst?.id).toBe('low');
  });

  it('never calls a Short with a hidden count the best one in its role', () => {
    const b = roleBreakdown([short({ id: 'hidden', role: 'ai_news', views: null }), short({ id: 'known', role: 'ai_news', views: 5 })]);
    expect(b.rows[0].best?.id).toBe('known');
    expect(b.rows[0].worst?.id).toBe('known');
  });

  it('sorts a role whose counts are all hidden last instead of treating it as a zero', () => {
    const b = roleBreakdown([
      short({ role: 'ai_news', views: null }),
      short({ role: 'class_topic', views: 1 }),
    ]);
    expect(b.rows.map((r) => r.role)).toEqual(['class_topic', 'ai_news']);
  });

  it('a role sitting at zero views still outranks one whose counts cannot be read', () => {
    // A Short posted minutes ago really does sit at 0 views, so 0 and "hidden" must not tie.
    const b = roleBreakdown([
      short({ role: 'ai_news', views: null }),
      short({ role: 'class_topic', views: 0 }),
    ]);
    expect(b.rows.map((r) => [r.role, r.median])).toEqual([['class_topic', 0], ['ai_news', null]]);
  });

  it('counts how many Shorts had no stored plan', () => {
    const b = roleBreakdown([short({ role: 'ai_news' }), short({ id: 'x' }), short({ id: 'y' })]);
    expect(b.unrecorded).toBe(2);
  });
});

describe('resultLines', () => {
  it('says there is nothing to compare when every count is hidden', () => {
    expect(resultLines(roleBreakdown([short({ views: null })]))[0]).toContain('nothing to compare');
  });

  it('refuses to report a role when the only group is the one we know nothing about', () => {
    const lines = resultLines(roleBreakdown([short({ views: 10 }), short({ views: 20 })]));
    expect(lines.join(' ')).toContain('has a stored plan, so the channel median is the only honest number');
    expect(lines.join(' ')).not.toContain('above the channel median');
  });

  it('says which side of the channel median a role sits on', () => {
    const lines = resultLines(roleBreakdown([
      short({ role: 'ai_news', views: 200 }),
      short({ role: 'viral_parody', views: 10 }),
      short({ views: 50 }),
    ]));
    expect(lines.some((l) => l.startsWith('ai_news:') && l.includes('above the channel median'))).toBe(true);
    expect(lines.some((l) => l.startsWith('viral_parody:') && l.includes('below the channel median'))).toBe(true);
  });

  it('reports the Shorts it left out rather than quietly dropping them', () => {
    const lines = resultLines(roleBreakdown([short({ role: 'ai_news', views: 10 }), short({ id: 'x', views: 20 })]));
    expect(lines.join(' ')).toContain('1 of 2 Shorts have no stored plan');
  });

  it('says views, never performance, because views is what was measured', () => {
    const text = resultLines(roleBreakdown([short({ role: 'ai_news', views: 10 })])).join(' ');
    expect(text).toContain('views');
    expect(text).not.toMatch(/performance|engagement|retention/i);
  });
});

/**
 * The channel as it really was on 2026-12-10. These numbers are the ones the argument with Piyush was
 * settled on, so a change in the reader that moves them is a change worth noticing.
 */
describe('the real channel, 26 Shorts captured 2026-12-10', () => {
  it('reads all 26 and puts the channel median at 26 views', () => {
    const b = roleBreakdown(captured());
    expect(b.shorts).toHaveLength(26);
    expect(b.channelMedian).toBe(26);
  });

  it('says plainly that none of them has a stored plan, instead of inventing groups', () => {
    const b = roleBreakdown(captured());
    expect(b.unrecorded).toBe(26);
    expect(b.rows).toHaveLength(1);
    expect(b.rows[0].role).toBe(UNRECORDED);
    expect(resultLines(b).join(' ')).toContain('the channel median is the only honest number');
  });

  it('keeps the one breakout Short visible rather than smoothing it into the median', () => {
    const b = roleBreakdown(captured());
    expect(b.rows[0].best?.views).toBe(1589);
    expect(b.rows[0].best?.title).toContain('GTA 6 is here');
  });

  it('groups only what a plan recorded: the two news Shorts, read as news', () => {
    const ids = new Set(CAPTURED_SHORTS.filter((s) => /AI News This Week|Anthropic investing/.test(s.title)).map((s) => s.id));
    expect(ids.size).toBe(2);
    const b = roleBreakdown(captured((id) => (ids.has(id) ? 'ai_news' : null)));
    const news = b.rows.find((r) => r.role === 'ai_news');
    expect(news?.count).toBe(2);
    expect(news?.median).toBe(138);
    expect(b.unrecorded).toBe(24);
    expect(resultLines(b).join(' ')).toContain('24 of 26 Shorts have no stored plan');
  });

  it('the fixture is the capture it claims to be', () => {
    expect(CHANNEL_ID).toBe('UCb23caPCK7xW8roOkr_iKRA');
    expect(READ_AT.slice(0, 10)).toBe('2026-12-10');
  });
});

describe('readOurShorts', () => {
  const now = Date.parse('2026-12-11T00:00:00.000Z');
  const iso = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();

  /** A fake Data API: one page of uploads, then the video details for those ids. */
  const api = (videos: { id: string; seconds: number; ageDays: number; views?: string }[], pages = 1) => {
    const calls: string[] = [];
    let page = 0;
    const get = async (path: string, params: Record<string, string>): Promise<unknown> => {
      calls.push(`${path}:${params.pageToken ?? ''}`);
      if (path === 'playlistItems') {
        page += 1;
        const slice = videos.slice((page - 1) * 50, page * 50);
        return { items: slice.map((v) => ({ contentDetails: { videoId: v.id } })), ...(page < pages ? { nextPageToken: `p${page}` } : {}) };
      }
      const ids = new Set(params.id.split(','));
      return {
        items: videos.filter((v) => ids.has(v.id)).map((v) => ({
          id: v.id,
          snippet: { title: `Short ${v.id}`, channelTitle: 'Colaberry', channelId: CHANNEL_ID, publishedAt: iso(v.ageDays) },
          statistics: v.views === undefined ? {} : { viewCount: v.views },
          contentDetails: { duration: `PT${v.seconds}S` },
        })),
      };
    };
    return { get, calls };
  };

  it('keeps Shorts and drops full-length videos', async () => {
    const { get } = api([{ id: 'short', seconds: 44, ageDays: 2, views: '100' }, { id: 'long', seconds: 600, ageDays: 2, views: '100' }]);
    const out = await readOurShorts(CHANNEL_ID, get, now);
    expect(out.map((s) => s.id)).toEqual(['short']);
  });

  it('drops a Short older than the window', async () => {
    const { get } = api([{ id: 'recent', seconds: 30, ageDays: 10, views: '1' }, { id: 'ancient', seconds: 30, ageDays: 400, views: '1' }]);
    const out = await readOurShorts(CHANNEL_ID, get, now);
    expect(out.map((s) => s.id)).toEqual(['recent']);
  });

  it('honours a shorter window when asked', async () => {
    const { get } = api([{ id: 'a', seconds: 30, ageDays: 3, views: '1' }, { id: 'b', seconds: 30, ageDays: 40, views: '1' }]);
    expect((await readOurShorts(CHANNEL_ID, get, now, { withinDays: 7 })).map((s) => s.id)).toEqual(['a']);
  });

  it('reads a hidden view count as null, not zero', async () => {
    const { get } = api([{ id: 'hidden', seconds: 30, ageDays: 1 }]);
    expect((await readOurShorts(CHANNEL_ID, get, now))[0].views).toBeNull();
  });

  it('builds the Shorts url, not the watch url, so a link opens where the Short lives', async () => {
    const { get } = api([{ id: 'abc', seconds: 30, ageDays: 1, views: '5' }]);
    expect((await readOurShorts(CHANNEL_ID, get, now))[0].url).toBe('https://www.youtube.com/shorts/abc');
  });

  it('asks the uploads playlist for this channel, which is its id with UU in place of UC', async () => {
    const seen: Record<string, string>[] = [];
    const get = async (path: string, params: Record<string, string>): Promise<unknown> => {
      seen.push({ path, ...params });
      return { items: [] };
    };
    await readOurShorts('UCb23caPCK7xW8roOkr_iKRA', get, now);
    expect(seen[0].playlistId).toBe('UUb23caPCK7xW8roOkr_iKRA');
  });

  it('marks every Short unrecorded when the caller knows no roles', async () => {
    const { get } = api([{ id: 'a', seconds: 30, ageDays: 1, views: '5' }]);
    expect((await readOurShorts(CHANNEL_ID, get, now))[0].role).toBe(UNRECORDED);
  });

  it('takes the role from the caller when the caller knows it', async () => {
    const { get } = api([{ id: 'a', seconds: 30, ageDays: 1, views: '5' }]);
    const out = await readOurShorts(CHANNEL_ID, get, now, {}, (id) => (id === 'a' ? 'class_topic' : null));
    expect(out[0].role).toBe('class_topic');
  });

  it('lets the API failure through rather than reporting it as a channel with no Shorts', async () => {
    const get = async (): Promise<unknown> => { throw Object.assign(new Error('YouTube API rejected: quotaExceeded'), { name: 'RateLimitError' }); };
    await expect(readOurShorts(CHANNEL_ID, get, now)).rejects.toThrow('quotaExceeded');
  });

  it('reads the whole breakdown in one call', async () => {
    const { get } = api([{ id: 'a', seconds: 30, ageDays: 1, views: '10' }, { id: 'b', seconds: 30, ageDays: 2, views: '30' }]);
    const b = await readChannelResults(CHANNEL_ID, get, now);
    expect(b.channelMedian).toBe(20);
    expect(b.shorts.map((s) => s.id)).toEqual(['a', 'b']);
  });
});

describe('runChannelResults', () => {
  const NOW = Date.parse('2026-12-11T15:00:00.000Z');
  const iso = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString();

  /** The same fake Data API the reader tests use: one page of uploads, then details for those ids. */
  const api = (videos: { id: string; seconds: number; ageDays: number; views: string }[]) => ({
    get: async (path: string, params: Record<string, string>): Promise<unknown> => {
      if (path === 'playlistItems') return { items: videos.map((v) => ({ contentDetails: { videoId: v.id } })) };
      const ids = new Set(params.id.split(','));
      return {
        items: videos.filter((v) => ids.has(v.id)).map((v) => ({
          id: v.id,
          snippet: { title: `Short ${v.id}`, channelTitle: 'Colaberry', channelId: CHANNEL_ID, publishedAt: iso(v.ageDays) },
          statistics: { viewCount: v.views },
          contentDetails: { duration: `PT${v.seconds}S` },
        })),
      };
    },
  });

  it('hands the caller\'s lookup to the read, so a recorded Short keeps its planned role', async () => {
    const { get } = api([{ id: 'a', seconds: 30, ageDays: 1, views: '5' }]);
    const out = await runChannelResults({ channelId: CHANNEL_ID }, { get, now: NOW, roleOf: (id) => (id === 'a' ? 'ai_news' : null) });
    expect(out.shorts[0].role).toBe('ai_news');
    expect(out.rows.map((r) => r.role)).toEqual(['ai_news']);
  });

  it('without a lookup every Short comes back unrecorded, never guessed from its title', async () => {
    const { get } = api([{ id: 'a', seconds: 30, ageDays: 1, views: '5' }]);
    const out = await runChannelResults({ channelId: CHANNEL_ID }, { get, now: NOW });
    expect(out.shorts[0].role).toBe(UNRECORDED);
    expect(out.unrecorded).toBe(1);
  });
});
