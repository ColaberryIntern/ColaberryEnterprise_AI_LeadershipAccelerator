import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import VideosPanel from '../VideosPanel';
import * as videosModule from '../../../../../services/brandVideosApi';
import * as clipsModule from '../../../../../services/brandClipsApi';

/** BE5.1: the Videos tab. Paste links with tags, see the result, refuse an oversize or non-MP4 file, link Monday recordings. */

jest.mock('../../../../../services/brandVideosApi', () => {
  const actual = jest.requireActual('../../../../../services/brandVideosApi');
  return { ...actual, listVideos: jest.fn(), addLinks: jest.fn(), linkRecordings: jest.fn(), uploadVideo: jest.fn(),
    listTranscripts: jest.fn(), requestTranscript: jest.fn(), retryTranscript: jest.fn() };
});
jest.mock('../../../../../services/brandClipsApi', () => ({ ...jest.requireActual('../../../../../services/brandClipsApi'), listClips: jest.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = videosModule as jest.Mocked<typeof videosModule>;
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const video = (id: string, over: Partial<videosModule.Video> = {}): videosModule.Video => ({
  id, kind: 'link', title: `Video ${id}`, source: 'youtube.com', url: `https://youtu.be/${id}`, duration_ms: null,
  problem: [], audience: [], session: [], tags: ['video'], live_session_id: null, created_at: '2026-12-12T18:00:00.000Z', ...over,
});

let host: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const all = (sel: string) => Array.from(host.querySelectorAll(sel)) as HTMLElement[];
const button = (label: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined) => { if (!el) throw new Error('missing'); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
function typeInto(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function pickFile(file: File) {
  const input = host.querySelector('[data-testid="video-file-input"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await flush();
}
async function mount() { await act(async () => { root.render(<VideosPanel brandId={BRAND} />); }); await flush(); }
function sizedFile(name: string, type: string, size: number): File {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
}

beforeEach(() => {
  jest.clearAllMocks();
  api.listTranscripts.mockResolvedValue([]);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('VideosPanel', () => {
  it('lists videos with source, duration and facet badges', async () => {
    api.listVideos.mockResolvedValue([
      video('a', { problem: ['month-end close'], audience: ['cfo'] }),
      video('b', { kind: 'file', source: 'upload', url: null, duration_ms: 94_000, live_session_id: 's1', session: ['2026-12-07'] }),
    ]);
    await mount();
    const cards = all('[data-testid="video-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('Problem: month-end close');
    expect(cards[0].querySelector('a')?.getAttribute('href')).toBe('https://youtu.be/a');
    expect(cards[1].textContent).toContain('Uploaded · 1:34');
    expect(cards[1].textContent).toContain('Monday session');
  });

  it('pasting links sends them with the facets and reports what was added', async () => {
    api.listVideos.mockResolvedValue([]);
    api.addLinks.mockResolvedValue({ created: 2, already: 1, invalid: [{ line: 4, url: 'x', reason: 'That is not a web address.' }], videos: [] });
    await mount();
    typeInto(host.querySelector('#be-video-links') as HTMLTextAreaElement, 'https://youtu.be/1\nhttps://youtu.be/2');
    typeInto(host.querySelector('#be-video-audience') as HTMLInputElement, 'CFO');
    await click(button('Add links'));
    expect(api.addLinks).toHaveBeenCalledWith(BRAND, 'https://youtu.be/1\nhttps://youtu.be/2', { audience: 'CFO' });
    expect(host.querySelector('[data-testid="videos-notice"]')?.textContent).toBe('Added 2, already here 1. Not added: line 4: That is not a web address.');
    expect((host.querySelector('#be-video-links') as HTMLTextAreaElement).value).toBe('');
    expect(api.listVideos).toHaveBeenCalledTimes(2);
  });

  it('a file over the limit is refused with a message and never sent (acceptance)', async () => {
    api.listVideos.mockResolvedValue([]);
    await mount();
    await pickFile(sizedFile('big.mp4', 'video/mp4', 300 * 1024 * 1024));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('That video is 300.0 MB; the limit is 200 MB. Paste a link to it instead.');
    expect(api.uploadVideo).not.toHaveBeenCalled();
  });

  it('a non-MP4 file is refused with a message', async () => {
    api.listVideos.mockResolvedValue([]);
    await mount();
    await pickFile(sizedFile('clip.mov', 'video/quicktime', 1000));
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/Only MP4 videos/);
    expect(api.uploadVideo).not.toHaveBeenCalled();
  });

  it('an MP4 under the limit uploads with its facets; a re-upload says it was already there', async () => {
    api.listVideos.mockResolvedValue([]);
    api.uploadVideo.mockResolvedValue({ reused: true });
    await mount();
    typeInto(host.querySelector('#be-video-problem') as HTMLInputElement, 'close');
    await pickFile(sizedFile('demo.mp4', 'video/mp4', 5 * 1024 * 1024));
    expect(api.uploadVideo).toHaveBeenCalledWith(BRAND, expect.any(File), 'demo', { problem: 'close' });
    expect(host.querySelector('[data-testid="videos-notice"]')?.textContent).toBe('That video was already in the library.');
  });

  it('Monday recordings: reports counts, or says there are none', async () => {
    api.listVideos.mockResolvedValue([]);
    api.linkRecordings.mockResolvedValueOnce({ created: 1, already: 2, skipped: 0 }).mockResolvedValueOnce({ created: 0, already: 0, skipped: 0 });
    await mount();
    await click(button('Monday recordings'));
    expect(host.querySelector('[data-testid="videos-notice"]')?.textContent).toBe('Monday recordings: added 1, already here 2.');
    await click(button('Monday recordings'));
    expect(host.querySelector('[data-testid="videos-notice"]')?.textContent).toBe('No Monday recordings with a link in the last 12 weeks.');
  });

  it('a failed load shows Try again', async () => {
    api.listVideos.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([video('a')]);
    await mount();
    expect(host.textContent).toContain('Could not load your videos.');
    await click(button('Try again'));
    expect(all('[data-testid="video-card"]')).toHaveLength(1);
  });
});

describe('brandVideosApi helpers', () => {
  it('duration and facet tags', () => {
    expect(videosModule.duration(94_000)).toBe('1:34');
    expect(videosModule.duration(3_725_000)).toBe('1:02:05');
    expect(videosModule.duration(null)).toBe('');
    expect(videosModule.facetTagList({ problem: ' Close ', audience: '' })).toEqual(['problem:close']);
    expect(videosModule.fileProblem({ size: 0, type: 'video/mp4' })).toBe('The file is empty.');
    expect(videosModule.fileProblem({ size: videosModule.MAX_VIDEO_BYTES, type: 'video/mp4' })).toBeNull();
  });

  it('BE5.2: each card shows its transcript state and the one button it needs', async () => {
    api.listVideos.mockResolvedValue([
      video('up', { kind: 'file', source: 'upload', url: null }),
      video('yt'),
      video('done', { kind: 'file', source: 'upload', url: null }),
      video('bad', { kind: 'file', source: 'upload', url: null }),
    ]);
    api.listTranscripts.mockResolvedValue([
      { video_id: 'done', provider: 'whisper', status: 'done', error_class: null, attempts: 1, can_retry: false, duration_s: 94 },
      { video_id: 'bad', provider: 'whisper', status: 'failed', error_class: 'RateLimitError', attempts: 1, can_retry: true, duration_s: null },
    ]);
    await mount();
    const lines = all('[data-testid="transcript-line"]').map((l) => l.textContent);
    expect(lines).toEqual([
      'No transcript yet.Transcribe',
      'Links cannot be transcribed here.',
      'Transcript ready (1:34).Clips',
      'Transcript failed: the transcription service was busy.Retry transcript',
    ]);
  });

  it('BE5.3: a transcribed video opens and closes its clip review; others have no Clips button', async () => {
    api.listVideos.mockResolvedValue([video('done', { kind: 'file', source: 'upload', url: null }), video('up', { kind: 'file', source: 'upload', url: null })]);
    api.listTranscripts.mockResolvedValue([{ video_id: 'done', provider: 'whisper', status: 'done', error_class: null, attempts: 1, can_retry: false, duration_s: 94 }]);
    (clipsModule.listClips as jest.Mock).mockResolvedValue([]);
    await mount();
    expect(all('button').filter((b) => b.textContent === 'Clips')).toHaveLength(1);
    await click(button('Clips'));
    expect(host.querySelector('[data-testid="clip-review"]')).not.toBeNull();
    expect(button('Suggest clips')).toBeDefined();
    await click(button('Hide clips'));
    expect(host.querySelector('[data-testid="clip-review"]')).toBeNull();
  });

  it('BE5.2: Transcribe queues it, Retry re-queues it, and the page says so', async () => {
    api.listVideos.mockResolvedValue([video('up', { kind: 'file', source: 'upload', url: null, title: 'Close in 3 days' })]);
    api.requestTranscript.mockResolvedValue({ video_id: 'up', provider: 'whisper', status: 'queued', error_class: null, attempts: 0, can_retry: false, duration_s: null });
    await mount();
    await click(button('Transcribe'));
    expect(api.requestTranscript).toHaveBeenCalledWith(BRAND, 'up');
    expect(host.querySelector('[data-testid="videos-notice"]')?.textContent).toBe('Transcript queued for "Close in 3 days". It runs within 10 minutes.');
  });

  it('BE5.2: Retry re-queues a failed transcript; after the last attempt there is no button and the page says why', async () => {
    api.listVideos.mockResolvedValue([video('up', { kind: 'file', source: 'upload', url: null, title: 'Close in 3 days' })]);
    api.listTranscripts.mockResolvedValue([{ video_id: 'up', provider: 'whisper', status: 'failed', error_class: 'UpstreamUnavailable', attempts: 1, can_retry: true, duration_s: null }]);
    api.retryTranscript.mockResolvedValue({ video_id: 'up', provider: 'whisper', status: 'queued', error_class: null, attempts: 1, can_retry: false, duration_s: null });
    await mount();
    await click(button('Retry transcript'));
    expect(api.retryTranscript).toHaveBeenCalledWith(BRAND, 'up');
    expect(api.requestTranscript).not.toHaveBeenCalled();

    api.listTranscripts.mockResolvedValue([{ video_id: 'up', provider: 'whisper', status: 'failed', error_class: 'TooLong', attempts: 3, can_retry: false, duration_s: null }]);
    act(() => root.unmount());
    root = createRoot(host);
    await mount();
    expect(button('Retry transcript')).toBeUndefined();
    expect(all('[data-testid="transcript-line"]')[0].textContent).toBe('Transcript failed: the video is over about 69 minutes. It will not be retried.');
  });

  it('BE5.2: transcript states failing to load never hides the videos', async () => {
    api.listVideos.mockResolvedValue([video('a')]);
    api.listTranscripts.mockRejectedValue(new Error('500'));
    await mount();
    expect(all('[data-testid="video-card"]')).toHaveLength(1);
    expect(host.textContent).not.toContain('Could not load your videos.');
  });
});
