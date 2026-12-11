import { channelUploadIds, channelUploads, videosById, type ApiGet } from '../youtubeApi';

/**
 * The two additions the Shorts reader needed: a length the caller chooses (the demand job still gets
 * full-length only, by default) and paging over a channel's uploads. The default matters most - the
 * demand job compares full-length lessons, and a Short slipping into that comparison would be a
 * silent change to what it recommends.
 */

const NOW = Date.parse('2026-12-11T00:00:00.000Z');
const iso = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString();

const video = (id: string, duration: string, views: string | undefined = '100') => ({
  id,
  snippet: { title: `Video ${id}`, channelTitle: 'Colaberry', channelId: 'UCchannel00000000000000', publishedAt: iso(1) },
  statistics: views === undefined ? {} : { viewCount: views },
  contentDetails: { duration },
});

const detailsApi = (items: ReturnType<typeof video>[]): ApiGet => async (path, params) => {
  if (path !== 'videos') throw new Error(`unexpected path ${path}`);
  const ids = new Set(params.id.split(','));
  return { items: items.filter((v) => ids.has(v.id)) };
};

describe('videosById and the length it keeps', () => {
  const items = [video('shortOne', 'PT44S'), video('atTheLine', 'PT180S'), video('justOver', 'PT181S'), video('lesson', 'PT10M')];
  const ids = items.map((v) => v.id);

  it('keeps full-length only when no length is asked for, which is what the demand job relies on', async () => {
    const out = await videosById(ids, detailsApi(items), NOW);
    expect(out.map((v) => v.id)).toEqual(['justOver', 'lesson']);
  });

  it('keeps Shorts when asked for them, up to and including three minutes', async () => {
    const out = await videosById(ids, detailsApi(items), NOW, 'short');
    expect(out.map((v) => v.id)).toEqual(['shortOne', 'atTheLine']);
  });

  it('keeps both when asked for any length', async () => {
    const out = await videosById(ids, detailsApi(items), NOW, 'any');
    expect(out.map((v) => v.id)).toEqual(ids);
  });

  it('a duration it cannot parse is not a Short, because zero seconds is a failure to read it', async () => {
    const odd = [video('unreadable', 'not a duration')];
    expect((await videosById(['unreadable'], detailsApi(odd), NOW, 'short')).map((v) => v.id)).toEqual([]);
    expect((await videosById(['unreadable'], detailsApi(odd), NOW, 'any')).map((v) => v.id)).toEqual(['unreadable']);
  });

  it('asks for the ids in batches of fifty', async () => {
    const many = Array.from({ length: 51 }, (_, i) => video(`v${i}`, 'PT30S'));
    const seen: string[] = [];
    const get: ApiGet = async (path, params) => {
      seen.push(params.id);
      const want = new Set(params.id.split(','));
      return { items: many.filter((v) => want.has(v.id)) };
    };
    const out = await videosById(many.map((v) => v.id), get, NOW, 'short');
    expect(out).toHaveLength(51);
    expect(seen).toHaveLength(2);
    expect(seen[0].split(',')).toHaveLength(50);
  });
});

describe('channelUploadIds', () => {
  /** Pages of upload ids, with a next-page token on every page but the last. */
  const uploadsApi = (pages: string[][]) => {
    const asked: (string | undefined)[] = [];
    const get: ApiGet = async (path, params) => {
      if (path !== 'playlistItems') throw new Error(`unexpected path ${path}`);
      asked.push(params.pageToken);
      const index = params.pageToken ? Number(params.pageToken.replace('p', '')) : 0;
      const page = pages[index] ?? [];
      return {
        items: page.map((id) => ({ contentDetails: { videoId: id } })),
        ...(index + 1 < pages.length ? { nextPageToken: `p${index + 1}` } : {}),
      };
    };
    return { get, asked };
  };

  it('reads one page by default, because most callers only want the latest uploads', async () => {
    const { get, asked } = uploadsApi([['a', 'b'], ['c']]);
    expect(await channelUploadIds('UCchannel00000000000000', get)).toEqual(['a', 'b']);
    expect(asked).toEqual([undefined]);
  });

  it('follows the next-page token up to the page limit', async () => {
    const { get, asked } = uploadsApi([['a'], ['b'], ['c'], ['d']]);
    expect(await channelUploadIds('UCchannel00000000000000', get, 3)).toEqual(['a', 'b', 'c']);
    expect(asked).toEqual([undefined, 'p1', 'p2']);
  });

  it('stops at the last page rather than spending the whole page budget', async () => {
    const { get, asked } = uploadsApi([['a'], ['b']]);
    expect(await channelUploadIds('UCchannel00000000000000', get, 8)).toEqual(['a', 'b']);
    expect(asked).toHaveLength(2);
  });

  it('reads at least one page even when asked for none', async () => {
    const { get, asked } = uploadsApi([['a']]);
    expect(await channelUploadIds('UCchannel00000000000000', get, 0)).toEqual(['a']);
    expect(asked).toHaveLength(1);
  });

  it('turns the channel id into its uploads playlist id', async () => {
    const seen: Record<string, string>[] = [];
    const get: ApiGet = async (path, params) => { seen.push(params); return { items: [] }; };
    await channelUploadIds('UCb23caPCK7xW8roOkr_iKRA', get);
    expect(seen[0].playlistId).toBe('UUb23caPCK7xW8roOkr_iKRA');
  });
});

describe('channelUploads, which the demand job calls', () => {
  it('still returns full-length uploads only, newest first', async () => {
    const items = [video('lesson', 'PT12M'), video('aShort', 'PT30S')];
    const get: ApiGet = async (path, params) => {
      if (path === 'playlistItems') return { items: items.map((v) => ({ contentDetails: { videoId: v.id } })) };
      const want = new Set(params.id.split(','));
      return { items: items.filter((v) => want.has(v.id)) };
    };
    expect((await channelUploads('UCchannel00000000000000', get, NOW)).map((v) => v.id)).toEqual(['lesson']);
  });
});
