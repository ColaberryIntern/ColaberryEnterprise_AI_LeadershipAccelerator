import { channelIdentity, handoffChecklist, parseYoutubeVideoUrl, recordYoutubeUrl, setYoutubeChannel, type HandoffBrief, type HandoffStore } from '../youtubeHandoff';
import { OembedError, youtubeAuthor, type FetchLike } from '../youtubeOembed';
import { buildYoutubePackage } from '../youtubePackage';

const ID = 'dQw4w9WgXcQ';
const CHANNEL = { handle: '@splitthework', channel_url: 'https://www.youtube.com/@splitthework' };

describe('YouTube URLs (BE6.4)', () => {
  it('accepts watch, shorts, live and youtu.be links and normalizes them', () => {
    for (const u of [`https://www.youtube.com/watch?v=${ID}&t=3`, `https://youtube.com/shorts/${ID}`, `https://m.youtube.com/watch?v=${ID}`, `https://youtu.be/${ID}?si=x`, `https://www.youtube.com/live/${ID}`, `http://www.youtube.com/watch?v=${ID}`]) {
      expect(parseYoutubeVideoUrl(u)).toEqual({ video_id: ID, url: `https://www.youtube.com/watch?v=${ID}` });
    }
  });

  it('refuses malformed links, other hosts and bad video ids', () => {
    for (const u of ['not a url', 'https://vimeo.com/123', `https://notyoutube.com/watch?v=${ID}`, 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/watch?v=abcdefghij', 'https://youtu.be/abcdefghijkl', 'https://www.youtube.com/@splitthework',
      `https://youtube.com.evil.test/watch?v=${ID}`, `ftp://youtu.be/${ID}`, 'https://youtu.be/']) {
      expect(parseYoutubeVideoUrl(u)).toBeNull();
    }
  });

  it('reads a channel identity from a handle, a handle URL or a channel id URL', () => {
    expect(channelIdentity('@SplitTheWork')).toBe('@splitthework');
    expect(channelIdentity('https://www.youtube.com/@SplitTheWork/videos')).toBe('@splitthework');
    expect(channelIdentity('https://www.youtube.com/channel/UC1234567890123456789012')).toBe('UC1234567890123456789012');
    expect(channelIdentity('https://vimeo.com/@x')).toBeNull();
    expect(channelIdentity('splitthework')).toBeNull();
  });

  it('the checklist carries the package values in order and ends with the paste-back', () => {
    const pkg = buildYoutubePackage({ series_name: 'The Split', host: 'avatar', format: 'short', hook: 'Invoices re-keyed', on_screen_text: ['A'], next_step: 'Join Monday.', length_s_min: 30, disclosure_line: null },
      { brand_name: 'Split the Work', playlists: ['The Split'] });
    const steps = handoffChecklist(pkg);
    expect(steps.map((s) => s.step)[0]).toMatch(/Upload the master/);
    expect(steps).toContainEqual({ step: 'Title', value: 'Invoices re-keyed' });
    expect(steps).toContainEqual({ step: 'Altered or synthetic content', value: 'Yes' });
    expect(steps).toContainEqual({ step: 'Made for kids', value: 'No' });
    expect(steps[steps.length - 1].step).toMatch(/paste the video URL back/);
  });
});

function store(over: Partial<HandoffBrief> = {}, channel: typeof CHANNEL | null = CHANNEL) {
  const brief: HandoffBrief = { id: 'brief-1', status: 'delivered', youtube_video_id: null, youtube_url: null, ...over };
  const s: HandoffStore = {
    get: jest.fn(async () => brief),
    channel: jest.fn(async () => channel),
    publish: jest.fn(async (_b, _id, video) => { Object.assign(brief, { status: 'published', youtube_video_id: video.video_id, youtube_url: video.url }); return true; }),
  };
  return { s, brief };
}
const onChannel = async () => ({ kind: 'found' as const, author_url: 'https://www.youtube.com/@SplitTheWork' });
const input = (url = `https://youtu.be/${ID}`) => ({ brandId: 'brand-1', briefId: 'brief-1', url, actorAdminId: 'p-1' });

describe('recordYoutubeUrl (BE6.4, BCE-45)', () => {
  it('a public video on the brand channel publishes the brief; pasting it again is already, one write', async () => {
    const { s } = store();
    expect(await recordYoutubeUrl(input(), s, onChannel)).toEqual({ brief_id: 'brief-1', youtube_url: `https://www.youtube.com/watch?v=${ID}`, youtube_video_id: ID, already: false });
    expect((await recordYoutubeUrl(input(`https://www.youtube.com/watch?v=${ID}`), s, onChannel)).already).toBe(true);
    expect(s.publish).toHaveBeenCalledTimes(1);
  });

  it('a video on another channel is refused with WrongChannel and nothing is written', async () => {
    const { s } = store();
    await expect(recordYoutubeUrl(input(), s, async () => ({ kind: 'found', author_url: 'https://www.youtube.com/@someoneelse' })))
      .rejects.toMatchObject({ status: 422, errorClass: 'WrongChannel' });
    expect(s.publish).not.toHaveBeenCalled();
  });

  it('a malformed URL is 400 before anything is read', async () => {
    const { s } = store();
    await expect(recordYoutubeUrl(input('https://vimeo.com/1'), s, onChannel)).rejects.toMatchObject({ status: 400, errorClass: 'InvalidYoutubeUrl' });
    expect(s.get).not.toHaveBeenCalled();
  });

  it('refuses: no channel set, a video that is not public, YouTube unreachable', async () => {
    await expect(recordYoutubeUrl(input(), store({}, null).s, onChannel)).rejects.toMatchObject({ status: 409, errorClass: 'NoChannel' });
    await expect(recordYoutubeUrl(input(), store().s, async () => ({ kind: 'not_public' }))).rejects.toMatchObject({ status: 422, errorClass: 'VideoNotPublic' });
    await expect(recordYoutubeUrl(input(), store().s, async () => { throw new OembedError('down', 'UpstreamUnavailable'); })).rejects.toMatchObject({ status: 503, errorClass: 'UpstreamUnavailable' });
  });

  it('refuses a brief not delivered, another video on a published brief, a race and a video used elsewhere', async () => {
    await expect(recordYoutubeUrl(input(), store({ status: 'ready' }).s, onChannel)).rejects.toMatchObject({ status: 409, errorClass: 'NotDelivered' });
    await expect(recordYoutubeUrl(input(), store({ status: 'published', youtube_video_id: 'aaaaaaaaaaa' }).s, onChannel)).rejects.toMatchObject({ status: 409, errorClass: 'AlreadyPublished' });
    const raced = store();
    (raced.s.publish as jest.Mock).mockResolvedValueOnce(false);
    await expect(recordYoutubeUrl(input(), raced.s, onChannel)).rejects.toMatchObject({ status: 409, errorClass: 'BriefChanged' });
    const dup = store();
    (dup.s.publish as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('Validation error'), { name: 'SequelizeUniqueConstraintError', parent: { constraint: 'uq_video_briefs_brand_youtube' } }));
    await expect(recordYoutubeUrl(input(), dup.s, onChannel)).rejects.toMatchObject({ status: 409, errorClass: 'DuplicateVideo' });
  });

  it('setYoutubeChannel stores the normalized handle; a bad address is 400', async () => {
    const set = jest.fn(async () => undefined);
    expect(await setYoutubeChannel('brand-1', 'https://www.youtube.com/@SplitTheWork', 'ali', { set })).toEqual(CHANNEL);
    expect(set).toHaveBeenCalledWith('brand-1', '@splitthework', 'https://www.youtube.com/@splitthework', 'ali');
    await expect(setYoutubeChannel('brand-1', 'Split the Work', 'ali', { set })).rejects.toMatchObject({ status: 400, errorClass: 'InvalidChannelUrl' });
    // oEmbed gives the owner as an @handle URL, so a UC-id channel could never match a video: refused up front.
    await expect(setYoutubeChannel('brand-1', 'https://www.youtube.com/channel/UC1234567890123456789012', 'ali', { set }))
      .rejects.toMatchObject({ status: 400, errorClass: 'InvalidChannelUrl', message: expect.stringContaining('@handle') });
  });
});

describe('youtubeAuthor: the read-only oEmbed lookup (BE6.4)', () => {
  beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());
  const noSleep = async () => undefined;
  const reply = (status: number, body: unknown = {}) => ({ status, json: async () => body });

  it('returns the channel address, with one GET to the oEmbed endpoint', async () => {
    const f = jest.fn(async () => reply(200, { author_url: 'https://www.youtube.com/@SplitTheWork' }));
    expect(await youtubeAuthor(`https://www.youtube.com/watch?v=${ID}`, f as unknown as FetchLike, noSleep)).toEqual({ kind: 'found', author_url: 'https://www.youtube.com/@SplitTheWork' });
    expect(f).toHaveBeenCalledTimes(1);
    expect((f.mock.calls[0] as unknown as [string])[0]).toMatch(/^https:\/\/www\.youtube\.com\/oembed\?format=json&url=/);
  });

  it('404 or 401 is not public, and is not retried', async () => {
    for (const status of [404, 401]) {
      const f = jest.fn(async () => reply(status));
      expect(await youtubeAuthor('u', f as unknown as FetchLike, noSleep)).toEqual({ kind: 'not_public' });
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it('a 5xx is retried once; two failures (or two timeouts) throw UpstreamUnavailable', async () => {
    const f = jest.fn().mockResolvedValueOnce(reply(503)).mockResolvedValueOnce(reply(200, { author_url: 'x' }));
    expect(await youtubeAuthor('u', f as unknown as FetchLike, noSleep)).toEqual({ kind: 'found', author_url: 'x' });
    const down = jest.fn(async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); });
    await expect(youtubeAuthor('u', down as unknown as FetchLike, noSleep)).rejects.toMatchObject({ error_class: 'UpstreamUnavailable', message: expect.stringMatching(/timeout/) });
    expect(down).toHaveBeenCalledTimes(2);
  });

  it('a 200 without an author, or not JSON, is a ContractViolation', async () => {
    await expect(youtubeAuthor('u', (async () => reply(200, {})) as unknown as FetchLike, noSleep)).rejects.toMatchObject({ error_class: 'ContractViolation' });
    await expect(youtubeAuthor('u', (async () => ({ status: 200, json: async () => { throw new SyntaxError('x'); } })) as unknown as FetchLike, noSleep)).rejects.toMatchObject({ error_class: 'ContractViolation' });
  });
});
