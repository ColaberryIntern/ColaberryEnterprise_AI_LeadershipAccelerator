/**
 * BE5.1 brand video library: add by link, bulk add, tags, duplicates, Monday recordings, and the upload
 * size refusal the phone page relies on (the upload itself is the existing library route).
 */
import { WorkflowError } from '../../content/contentWorkflowService';
import { MAX_VIDEO_BYTES, MediaStoreError, assertAcceptable } from '../../media/mediaStore';
import {
  BULK_MAX, FACET_MAX, VIDEO_TAG, addVideoLink, bulkAddVideoLinks, defaultTitle, facetTags, isVideo, linkSessionRecordings, listVideos,
  splitLinks, tagVideo, toVideoView, videoRowOf,
} from '../videoLibrary';
import { MediaAsset } from '../../../models';
import { memoryVideoStore } from './fixtures/videoFakes';

const TENANT = '11111111-1111-4111-8111-111111111111';
const BRAND = '0b7c6d1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ten = Array.from({ length: 10 }, (_, i) => `https://www.youtube.com/watch?v=vid${i}`);

describe('addVideoLink', () => {
  it('adds a link tagged video with its facets, titled from the host when unnamed', async () => {
    const { store } = memoryVideoStore();
    const out = await addVideoLink(store, { tenantId: TENANT, brandId: BRAND, url: ten[0], facets: { problem: 'Month-end close', audience: 'CFO' } });
    expect(out.already).toBe(false);
    expect(out.video).toMatchObject({ kind: 'link', source: 'youtube.com', url: ten[0], problem: ['month-end close'], audience: ['cfo'], session: [] });
    expect(out.video.tags).toEqual(expect.arrayContaining([VIDEO_TAG, 'problem:month-end close', 'audience:cfo']));
    expect(out.video.title).toBe('Video: youtube.com/watch');
  });

  it('the same link again: already=true, one row, the new tags merged in', async () => {
    const { store, rows } = memoryVideoStore();
    await addVideoLink(store, { tenantId: TENANT, brandId: BRAND, url: ten[0], facets: { problem: 'close' } });
    const again = await addVideoLink(store, { tenantId: TENANT, brandId: BRAND, url: ten[0], facets: { audience: 'cfo' } });
    expect(again.already).toBe(true);
    expect(rows).toHaveLength(1);
    expect(again.video.tags.sort()).toEqual(['audience:cfo', 'problem:close', 'video']);
  });

  it('a link already in the library without the video tag becomes a video (already=true)', async () => {
    const { store, seed } = memoryVideoStore();
    seed({ brand_id: BRAND, kind: 'link', source_url: ten[1], mime_type: 'text/uri-list', tags: ['q4'], original_filename: null });
    const out = await addVideoLink(store, { tenantId: TENANT, brandId: BRAND, url: ten[1] });
    expect(out.already).toBe(true);
    expect(out.video.tags.sort()).toEqual(['q4', 'video']);
  });

  it('a concurrent add that wins the unique index is read back, not a 409', async () => {
    const { store, rows } = memoryVideoStore({ raceOnce: true });
    const out = await addVideoLink(store, { tenantId: TENANT, brandId: BRAND, url: ten[2], facets: { session: '2026-12-14' } });
    expect(out.already).toBe(true);
    expect(rows).toHaveLength(1);
    expect(out.video.session).toEqual(['2026-12-14']);
  });

  it('the same URL in another brand is that brand\'s own video', async () => {
    const { store, rows } = memoryVideoStore();
    await addVideoLink(store, { tenantId: TENANT, brandId: BRAND, url: ten[0] });
    const other = await addVideoLink(store, { tenantId: TENANT, brandId: OTHER, url: ten[0] });
    expect(other.already).toBe(false);
    expect(rows).toHaveLength(2);
  });

  it.each([
    ['empty', '', 'LinkRequired'],
    ['not a URL', 'youtube video 4', 'LinkMalformed'],
    ['not http', 'javascript:alert(1)', 'LinkScheme'],
    ['over 2048 characters', `https://x.test/${'a'.repeat(2050)}`, 'LinkTooLong'],
  ])('a bad URL (%s) is a 400 and writes nothing', async (_n, url, cls) => {
    const { store, rows } = memoryVideoStore();
    await expect(addVideoLink(store, { tenantId: TENANT, brandId: BRAND, url })).rejects.toMatchObject({ status: 400, errorClass: cls });
    expect(rows).toHaveLength(0);
  });
});

describe('bulkAddVideoLinks', () => {
  it('10 links create 10; the same 10 again create 0 (acceptance)', async () => {
    const { store, rows } = memoryVideoStore();
    const first = await bulkAddVideoLinks(store, { tenantId: TENANT, brandId: BRAND, links: ten.join('\n') });
    expect(first).toMatchObject({ created: 10, already: 0, invalid: [] });
    const second = await bulkAddVideoLinks(store, { tenantId: TENANT, brandId: BRAND, links: ten.join('\n') });
    expect(second).toMatchObject({ created: 0, already: 10, invalid: [] });
    expect(rows).toHaveLength(10);
  });

  it('a bad line is reported by line number and the rest still go in', async () => {
    const { store, rows } = memoryVideoStore();
    const out = await bulkAddVideoLinks(store, { tenantId: TENANT, brandId: BRAND, links: [ten[0], 'not-a-link', ten[1]] });
    expect(out.created).toBe(2);
    expect(out.invalid).toEqual([{ line: 2, url: 'not-a-link', reason: expect.stringContaining('not a web address') }]);
    expect(rows).toHaveLength(2);
  });

  it('a link twice in one paste counts once', async () => {
    const { store, rows } = memoryVideoStore();
    const out = await bulkAddVideoLinks(store, { tenantId: TENANT, brandId: BRAND, links: `${ten[0]}\n${ten[0]}, ${ten[1]}` });
    expect(out).toMatchObject({ created: 2, already: 0 });
    expect(rows).toHaveLength(2);
  });

  it('boundaries: nothing pasted is a 400; more than the cap is a 400; exactly the cap is fine', async () => {
    const { store } = memoryVideoStore();
    await expect(bulkAddVideoLinks(store, { tenantId: TENANT, brandId: BRAND, links: '\n \n' })).rejects.toMatchObject({ status: 400, errorClass: 'LinkRequired' });
    const many = Array.from({ length: BULK_MAX + 1 }, (_, i) => `https://v.test/${i}`);
    await expect(bulkAddVideoLinks(store, { tenantId: TENANT, brandId: BRAND, links: many })).rejects.toMatchObject({ status: 400, errorClass: 'TooManyLinks' });
    const out = await bulkAddVideoLinks(store, { tenantId: TENANT, brandId: BRAND, links: many.slice(0, BULK_MAX) });
    expect(out.created).toBe(BULK_MAX);
  });

  it('a facet over the limit refuses the whole batch before any write', async () => {
    const { store, rows } = memoryVideoStore();
    await expect(bulkAddVideoLinks(store, { tenantId: TENANT, brandId: BRAND, links: ten, facets: { problem: 'x'.repeat(FACET_MAX + 1) } }))
      .rejects.toMatchObject({ status: 400, errorClass: 'TagTooLong' });
    expect(rows).toHaveLength(0);
  });

  it('a store failure is not swallowed as a bad line', async () => {
    const { store } = memoryVideoStore();
    store.createLink = async () => { throw new Error('connection reset'); };
    await expect(bulkAddVideoLinks(store, { tenantId: TENANT, brandId: BRAND, links: ten })).rejects.toThrow('connection reset');
  });
});

describe('listing, tagging and uploads', () => {
  it('lists uploaded MP4s and video links; skips images, PDFs, untagged links and other brands', async () => {
    const { store, seed } = memoryVideoStore();
    seed({ brand_id: BRAND, original_filename: 'demo.mp4', duration_ms: 94_000 });
    seed({ brand_id: BRAND, mime_type: 'image/png', original_filename: 'a.png' });
    seed({ brand_id: BRAND, mime_type: 'application/pdf', original_filename: 'a.pdf' });
    seed({ brand_id: BRAND, kind: 'link', source_url: 'https://x.test/article', mime_type: 'text/uri-list', original_filename: null });
    seed({ brand_id: OTHER, original_filename: 'theirs.mp4' });
    await addVideoLink(store, { tenantId: TENANT, brandId: BRAND, url: ten[0] });
    const videos = await listVideos(store, BRAND);
    expect(videos.map((v) => [v.kind, v.source])).toEqual([['link', 'youtube.com'], ['file', 'upload']]);
    expect(videos[1]).toMatchObject({ duration_ms: 94_000, url: null, title: 'A clip' });
  });

  it('tagVideo replaces only the facets given and keeps a link a video', async () => {
    const { store } = memoryVideoStore();
    const { video } = await addVideoLink(store, { tenantId: TENANT, brandId: BRAND, url: ten[0], facets: { problem: 'close', audience: 'cfo' } });
    const out = await tagVideo(store, BRAND, video.id, { problem: 'forecasting', session: null });
    expect(out.problem).toEqual(['forecasting']);
    expect(out.audience).toEqual(['cfo']);
    expect(out.tags).toContain(VIDEO_TAG);
  });

  it('tagVideo tags an uploaded file; an image or another brand\'s video is a 404', async () => {
    const { store, seed } = memoryVideoStore();
    const file = seed({ brand_id: BRAND });
    expect((await tagVideo(store, BRAND, file.id, { audience: 'COO' })).audience).toEqual(['coo']);
    const img = seed({ brand_id: BRAND, mime_type: 'image/png' });
    await expect(tagVideo(store, BRAND, img.id, { audience: 'coo' })).rejects.toMatchObject({ status: 404, errorClass: 'VideoNotFound' });
    await expect(tagVideo(store, OTHER, file.id, { audience: 'coo' })).rejects.toMatchObject({ status: 404 });
  });

  it('a video file over the size limit is refused with a message naming both sizes (acceptance)', () => {
    let err: unknown;
    try { assertAcceptable('video/mp4', MAX_VIDEO_BYTES + 1); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(MediaStoreError);
    expect(err).toMatchObject({ status: 413, errorClass: 'MediaTooLarge' });
    expect((err as Error).message).toMatch(/That video is 200\.0 MB; the limit is 200 MB\./);
    expect(() => assertAcceptable('video/mp4', MAX_VIDEO_BYTES)).not.toThrow();
  });

  it('a non-MP4 video type is refused with a sentence', () => {
    expect(() => assertAcceptable('video/quicktime', 10)).toThrow(/is not accepted\. Use PNG, JPEG, GIF, MP4 or PDF\./);
  });
});

describe('Monday recordings', () => {
  const recs = [
    { session_id: 's1', title: 'Week 7', session_date: '2026-11-30', recording_url: 'https://zoom.test/rec/1' },
    { session_id: 's2', title: 'Week 8', session_date: '2026-12-07', recording_url: 'https://zoom.test/rec/2' },
    { session_id: 's3', title: 'Old', session_date: '2026-08-03', recording_url: 'https://zoom.test/rec/0' },
    { session_id: 's4', title: 'Broken', session_date: '2026-12-07', recording_url: 'ftp://zoom.test/rec/4' },
  ];

  it('links each recording since the window as a session video; a re-run adds nothing (idempotent)', async () => {
    const { store, rows } = memoryVideoStore({ recordings: recs });
    const first = await linkSessionRecordings(store, { tenantId: TENANT, brandId: BRAND, since: '2026-09-21' });
    expect(first).toEqual({ created: 2, already: 0, skipped: 1 });
    const views = await listVideos(store, BRAND);
    expect(views.map((v) => [v.session[0], v.live_session_id]).sort()).toEqual([['2026-11-30', 's1'], ['2026-12-07', 's2']]);
    expect(views.find((v) => v.live_session_id === 's2')!.title).toBe('Monday session 2026-12-07: Week 8');
    const second = await linkSessionRecordings(store, { tenantId: TENANT, brandId: BRAND, since: '2026-09-21' });
    expect(second).toEqual({ created: 0, already: 2, skipped: 1 });
    expect(rows).toHaveLength(2);
  });

  it('no recordings: nothing happens', async () => {
    const { store } = memoryVideoStore();
    expect(await linkSessionRecordings(store, { tenantId: TENANT, brandId: BRAND, since: '2026-01-01' })).toEqual({ created: 0, already: 0, skipped: 0 });
  });
});

describe('videoRowOf (the real model shape)', () => {
  it('reads the timestamp from a real MediaAsset instance, whose plain key is createdAt (CI Postgres caught created_at)', () => {
    const at = new Date('2026-12-12T14:30:00.000Z');
    const a = MediaAsset.build({
      tenant_id: TENANT, brand_id: BRAND, kind: 'link', source_url: 'https://youtu.be/x', storage_key: null, mime_type: 'text/uri-list',
      tags: ['video'], alt_text: 'A video', metadata: {}, createdAt: at,
    } as never);
    const row = videoRowOf(a);
    expect(row.created_at).toBe('2026-12-12T14:30:00.000Z');
    expect(row).toMatchObject({ kind: 'link', source_url: 'https://youtu.be/x', tags: ['video'], duration_ms: null });
  });

  it('a row with no readable timestamp gives an empty string, never a thrown RangeError, and logs ContractViolation', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(videoRowOf({ get: () => ({ id: 'x', kind: 'file', mime_type: 'video/mp4', tags: [], metadata: {}, createdAt: 'not a date' }) }).created_at).toBe('');
    expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_video_created_at_unreadable', error_class: 'ContractViolation', context: { video_id: 'x' } });
    spy.mockRestore();
  });
});

describe('helpers', () => {
  it('facetTags: lowercased, prefixed, blanks skipped, over the limit refused', () => {
    expect(facetTags({ problem: ' Month-End Close ', audience: '', session: null })).toEqual(['problem:month-end close']);
    expect(() => facetTags({ audience: 'a'.repeat(FACET_MAX + 1) })).toThrow(WorkflowError);
    expect(facetTags({ audience: 'a'.repeat(FACET_MAX) })[0]).toHaveLength(40);
  });

  it('splitLinks: lines, commas and spaces; blanks dropped', () => {
    expect(splitLinks('a\n\n b, c  d')).toEqual(['a', 'b', 'c', 'd']);
    expect(splitLinks([' a ', '', 'b'])).toEqual(['a', 'b']);
  });

  it('isVideo and defaultTitle', () => {
    expect(isVideo({ kind: 'file', mime_type: 'video/mp4', tags: [] })).toBe(true);
    expect(isVideo({ kind: 'link', mime_type: 'text/uri-list', tags: [] })).toBe(false);
    expect(defaultTitle('https://www.loom.com/')).toBe('Video: loom.com');
    expect(toVideoView({ id: 'x', kind: 'link', source_url: 'bad', original_filename: null, mime_type: 'text/uri-list', duration_ms: null, tags: ['video'], alt_text: null, metadata: {}, created_at: 't' }).source).toBe('link');
  });
});
