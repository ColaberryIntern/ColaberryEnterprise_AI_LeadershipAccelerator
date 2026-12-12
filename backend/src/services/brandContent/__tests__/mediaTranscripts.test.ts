import { WorkflowError } from '../../content/contentWorkflowService';
import { TranscribeError } from '../../hire/hireVideoTranscribe';
import {
  getTranscript, mediaPathOf, processTranscript, requestTranscript, retryTranscript, runTranscripts, transcriptStates,
} from '../mediaTranscripts';
import {
  MAX_TRANSCRIPT_ATTEMPTS, chooseProvider, retryRefusal, segmentsFromVtt, segmentsFromWhisper, textOf, vttSeconds,
} from '../transcriptRules';
import { parseVtt } from '../../zoom/zoomTranscripts';
import {
  BRAND, LINK_VIDEO, MP4_VIDEO, OTHER_VIDEO, ROOM_RECORDING, SESSION_ID, SESSION_VIDEO, VTT, deps as fakeDeps, memoryTranscriptStore,
  memoryUsage, program,
} from './fixtures/transcriptFakes';

/**
 * BE5.2 brand video transcripts: provider choice, request and retry rules, and the cron worker, against an
 * in-memory store with the SQL store's idempotency rules. Zoom and OpenAI are always fakes here.
 */
const NOW = new Date('2026-12-08T12:00:00Z'); // 10 hours after a 7 to 8 PM Central class on 2026-12-07
const WINDOWS = new Map([[SESSION_ID, { session_date: '2026-12-07', start_time: '19:00:00', end_time: '20:00:00' }]]);
let clock = NOW;
const tick = (ms = 1000) => { clock = new Date(clock.getTime() + ms); return clock; };
const newStore = (extra: Partial<Parameters<typeof memoryTranscriptStore>[0]> = {}) =>
  memoryTranscriptStore({ windows: WINDOWS, clock: () => tick(), ...extra });

/** The worker's clock moves with the store's, as real time does, so a row queued earlier is older than the run. */
const deps: typeof fakeDeps = (store, over = {}) => fakeDeps(store, { now: () => tick(), ...over });

beforeEach(() => { clock = NOW; jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('transcriptRules', () => {
  const on = { zoomConfigured: true, openAiConfigured: true };
  it('a session recording uses Zoom, an MP4 uses whisper, any other link is unavailable', () => {
    expect(chooseProvider({ kind: 'link', mime_type: null, has_file: false, live_session_id: 's' }, on)).toMatchObject({ provider: 'zoom_vtt', status: 'queued' });
    expect(chooseProvider({ kind: 'file', mime_type: 'video/mp4', has_file: true, live_session_id: null }, on)).toMatchObject({ provider: 'whisper', status: 'queued' });
    expect(chooseProvider({ kind: 'link', mime_type: null, has_file: false, live_session_id: null }, on)).toMatchObject({ provider: 'none', status: 'unavailable', error_class: 'LinkNotTranscribable' });
  });
  it('no credentials: needs_setup with the provider named', () => {
    const off = { zoomConfigured: false, openAiConfigured: false };
    expect(chooseProvider({ kind: 'link', mime_type: null, has_file: false, live_session_id: 's' }, off)).toMatchObject({ status: 'needs_setup', error_class: 'ZoomNotConfigured' });
    expect(chooseProvider({ kind: 'file', mime_type: 'video/mp4', has_file: true, live_session_id: null }, off)).toMatchObject({ status: 'needs_setup', error_class: 'OpenAiNotConfigured' });
  });
  it('retry is refused for done, unavailable, queued and after the last attempt; allowed otherwise', () => {
    expect(retryRefusal({ status: 'done', attempts: 1 })).toBe('AlreadyDone');
    expect(retryRefusal({ status: 'unavailable', attempts: 0 })).toBe('NotTranscribable');
    expect(retryRefusal({ status: 'running', attempts: 0 })).toBe('AlreadyQueued');
    expect(retryRefusal({ status: 'failed', attempts: MAX_TRANSCRIPT_ATTEMPTS })).toBe('TooManyAttempts');
    expect(retryRefusal({ status: 'failed', attempts: MAX_TRANSCRIPT_ATTEMPTS - 1 })).toBeNull();
    expect(retryRefusal({ status: 'paused_cap', attempts: 0 })).toBeNull();
    expect(retryRefusal({ status: 'needs_setup', attempts: 0 })).toBeNull();
  });
  it('parses VTT time stamps with either separator, and rejects anything else', () => {
    expect(vttSeconds('01:02:03.500')).toBe(3723.5);
    expect(vttSeconds('00:00:01,250')).toBe(1.25);
    expect(vttSeconds('1:02')).toBeNaN();
  });
  it('a Zoom VTT becomes timed, speaker-labeled segments; broken cues are dropped', () => {
    const segs = segmentsFromVtt(parseVtt(VTT));
    expect(segs).toEqual([
      { start_s: 1, end_s: 4.5, speaker: 'Ali Muwwakkil', text: 'Map the work before you split it.' },
      { start_s: 5, end_s: 8, speaker: 'Ali Muwwakkil', text: 'The agent drafts, the person decides.' },
    ]);
    expect(textOf(segs)).toBe('Ali Muwwakkil: Map the work before you split it.\nAli Muwwakkil: The agent drafts, the person decides.');
    expect(segmentsFromVtt([{ start: 'x', end: '00:00:01.000', speaker: null, text: 'a' }, { start: '00:00:02.000', end: '00:00:01.000', speaker: null, text: 'b' }])).toEqual([]);
  });
  it('whisper segments are trimmed and rounded; empty or impossible ones are dropped (boundary)', () => {
    expect(segmentsFromWhisper([{ start: 0.123, end: 1.456, text: '  hi  ' }, { start: 2, end: 1, text: 'bad' }, { start: 3, end: 4, text: '   ' }]))
      .toEqual([{ start_s: 0.12, end_s: 1.46, speaker: null, text: 'hi' }]);
    expect(segmentsFromWhisper([])).toEqual([]);
  });
});

describe('requestTranscript', () => {
  it('queues Zoom for a session, whisper for an MP4, and marks a plain link unavailable', async () => {
    const store = newStore();
    const d = deps(store);
    expect((await requestTranscript(program(), SESSION_VIDEO, d)).transcript).toMatchObject({ provider: 'zoom_vtt', status: 'queued', can_retry: false });
    expect((await requestTranscript(program(), MP4_VIDEO, d)).transcript).toMatchObject({ provider: 'whisper', status: 'queued' });
    expect((await requestTranscript(program(), LINK_VIDEO, d)).transcript).toMatchObject({ provider: 'none', status: 'unavailable', error_class: 'LinkNotTranscribable', can_retry: false });
  });
  it('idempotent: asking twice returns the same row, already: true', async () => {
    const store = newStore();
    const first = await requestTranscript(program(), MP4_VIDEO, deps(store));
    const second = await requestTranscript(program(), MP4_VIDEO, deps(store));
    expect(first.already).toBe(false);
    expect(second.already).toBe(true);
    expect(store.rows.size).toBe(1);
  });
  it('another brand\'s video, or an unknown id, is a 404 and writes nothing', async () => {
    const store = newStore();
    await expect(requestTranscript(program(), OTHER_VIDEO, deps(store))).rejects.toMatchObject({ status: 404, errorClass: 'VideoNotFound' });
    await expect(requestTranscript(program(), '99999999-0000-4000-8000-000000000000', deps(store))).rejects.toBeInstanceOf(WorkflowError);
    expect(store.rows.size).toBe(0);
  });
  it('no OpenAI key: needs_setup, visible in the brand status list', async () => {
    const store = newStore();
    await requestTranscript(program(), MP4_VIDEO, deps(store, { config: () => ({ zoomConfigured: true, openAiConfigured: false }) }));
    expect(await transcriptStates(program(), { store })).toEqual([
      expect.objectContaining({ video_id: MP4_VIDEO, status: 'needs_setup', error_class: 'OpenAiNotConfigured', can_retry: true }),
    ]);
  });
});

describe('runTranscripts (the BrandTranscripts cron)', () => {
  it('Zoom happy path: the class VTT is stored once with speakers; a second run changes nothing', async () => {
    const store = newStore();
    const listRecordings = jest.fn(async () => [ROOM_RECORDING()]);
    const d = deps(store, { zoom: { listRecordings, downloadVtt: async () => VTT } });
    await requestTranscript(program(), SESSION_VIDEO, d);
    expect((await runTranscripts(d)).processed).toEqual({ done: 1 });
    const t = await getTranscript(program(), SESSION_VIDEO, d);
    expect(t).toMatchObject({ status: 'done', attempts: 1, duration_s: 8 });
    expect(t?.segments[0]).toMatchObject({ speaker: 'Ali Muwwakkil', start_s: 1 });
    expect(listRecordings).toHaveBeenCalledWith('2026-12-06', '2026-12-08');
    expect((await runTranscripts(d)).processed).toEqual({});
    expect(listRecordings).toHaveBeenCalledTimes(1);
  });
  it('whisper happy path: stored, usage recorded at the whisper price, the file path comes from the key', async () => {
    const store = newStore();
    const usage = memoryUsage();
    const whisper = jest.fn(async () => ({ duration: 120, segments: [{ start: 0, end: 4, text: 'Hello there.' }] }));
    const d = deps(store, { usage, whisper });
    await requestTranscript(program(), MP4_VIDEO, d);
    await runTranscripts(d);
    expect(whisper).toHaveBeenCalledWith(expect.stringContaining('aaaa'));
    expect(await getTranscript(program(), MP4_VIDEO, d)).toMatchObject({ status: 'done', text: 'Hello there.' });
    expect(usage.recorded).toEqual([0.012]);
  });
  it('too early after class: stays queued, not taken twice in one run, and is done on a later run', async () => {
    clock = new Date('2026-12-08T02:05:00Z');
    const store = newStore();
    const early = deps(store, { now: () => new Date('2026-12-08T02:06:00Z') }); // 6 minutes after class: inside the 15 minute settle
    await requestTranscript(program(), SESSION_VIDEO, early);
    const listRecordings = jest.fn(async () => [ROOM_RECORDING()]);
    expect((await runTranscripts({ ...early, zoom: { listRecordings, downloadVtt: async () => VTT } })).processed).toEqual({ queued: 1 });
    expect(listRecordings).not.toHaveBeenCalled();
    expect(store.rows.get(SESSION_VIDEO)).toMatchObject({ status: 'queued', error_class: 'WaitingForClassEnd', attempts: 0 });
    expect((await runTranscripts(deps(store, { now: () => new Date('2026-12-08T03:00:00Z') }))).processed).toEqual({ done: 1 });
  });
  it('Zoom transcript still missing 6 hours after class: failed NoZoomTranscript, retryable', async () => {
    const store = newStore();
    const d = deps(store, { zoom: { listRecordings: async () => [ROOM_RECORDING(false)], downloadVtt: async () => VTT } });
    await requestTranscript(program(), SESSION_VIDEO, d);
    await runTranscripts(d);
    expect(await getTranscript(program(), SESSION_VIDEO, d)).toMatchObject({ status: 'failed', error_class: 'NoZoomTranscript', attempts: 1, can_retry: true });
  });
  it('failure then retry works: an OpenAI error fails the row with its class, retry re-queues, the next run stores it', async () => {
    const store = newStore();
    const whisper = jest.fn().mockRejectedValueOnce(new TranscribeError('down', 'RateLimitError'))
      .mockResolvedValueOnce({ duration: 30, segments: [{ start: 0, end: 3, text: 'Second time.' }] });
    const d = deps(store, { whisper });
    await requestTranscript(program(), MP4_VIDEO, d);
    await runTranscripts(d);
    expect(await getTranscript(program(), MP4_VIDEO, d)).toMatchObject({ status: 'failed', error_class: 'RateLimitError', attempts: 1 });
    expect(await retryTranscript(program(), MP4_VIDEO, d)).toMatchObject({ status: 'queued', error_class: null });
    await expect(retryTranscript(program(), MP4_VIDEO, d)).rejects.toMatchObject({ status: 409, errorClass: 'AlreadyQueued' });
    await runTranscripts(d);
    expect(await getTranscript(program(), MP4_VIDEO, d)).toMatchObject({ status: 'done', attempts: 2, text: 'Second time.' });
    await expect(retryTranscript(program(), MP4_VIDEO, d)).rejects.toMatchObject({ status: 409, errorClass: 'AlreadyDone' });
  });
  it('after the last attempt a failed transcript is not retried', async () => {
    const store = newStore();
    const d = deps(store, { whisper: async () => { throw new TranscribeError('bad', 'MediaError'); } });
    await requestTranscript(program(), MP4_VIDEO, d);
    for (let i = 0; i < MAX_TRANSCRIPT_ATTEMPTS; i += 1) {
      await runTranscripts(d);
      if (i < MAX_TRANSCRIPT_ATTEMPTS - 1) await retryTranscript(program(), MP4_VIDEO, d);
    }
    await expect(retryTranscript(program(), MP4_VIDEO, d)).rejects.toMatchObject({ status: 409, errorClass: 'TooManyAttempts' });
  });
  it('at the daily AI cap: paused_cap and whisper is never called', async () => {
    const store = newStore();
    const whisper = jest.fn();
    const d = deps(store, { usage: memoryUsage(5), whisper });
    await requestTranscript(program(), MP4_VIDEO, d);
    await runTranscripts(d);
    expect(whisper).not.toHaveBeenCalled();
    expect(await getTranscript(program(), MP4_VIDEO, d)).toMatchObject({ status: 'paused_cap', error_class: 'DailyCapReached', can_retry: true });
  });
  it('needs_setup is retried only once the provider is configured', async () => {
    const store = newStore();
    const off = deps(store, { config: () => ({ zoomConfigured: false, openAiConfigured: false }) });
    await requestTranscript(program(), SESSION_VIDEO, off);
    await expect(retryTranscript(program(), SESSION_VIDEO, off)).rejects.toMatchObject({ status: 409, errorClass: 'ZoomNotConfigured' });
    expect(await retryTranscript(program(), SESSION_VIDEO, deps(store))).toMatchObject({ status: 'queued', provider: 'zoom_vtt' });
  });
  it('queues linked Monday sessions by itself, once', async () => {
    const store = newStore({ sessionVideos: [{ brand_id: BRAND, media_asset_id: SESSION_VIDEO }] });
    const d = deps(store);
    expect((await runTranscripts(d)).queuedSessions).toBe(1);
    expect((await runTranscripts(d)).queuedSessions).toBe(0);
    expect(store.rows.size).toBe(1);
    expect(store.rows.get(SESSION_VIDEO)?.status).toBe('done');
    // BE5.3: the Zoom recording start is kept so marked moments can be mapped to offsets.
    expect(store.rows.get(SESSION_VIDEO)?.recording_started_at).toEqual(new Date('2026-12-08T01:00:00Z'));
  });
  it('a run that died mid-transcript is marked failed (Stale) 45 minutes later', async () => {
    const store = newStore();
    const d = deps(store);
    await requestTranscript(program(), MP4_VIDEO, d);
    const row = store.rows.get(MP4_VIDEO)!;
    Object.assign(row, { status: 'running', started_at: new Date(NOW.getTime() - 46 * 60_000) });
    expect((await runTranscripts(d)).stale).toBe(1);
    expect(row).toMatchObject({ status: 'failed', error_class: 'Stale', attempts: 1 });
  });
  it('an unexpected error never escapes the worker: the row is failed UpstreamUnavailable', async () => {
    const store = newStore();
    const d = deps(store, { zoom: { listRecordings: async () => { throw new Error('socket hang up'); }, downloadVtt: async () => VTT } });
    await requestTranscript(program(), SESSION_VIDEO, d);
    const row = await store.claimNext(new Date(NOW.getTime() + 60_000), []);
    expect(await processTranscript(row!, d)).toBe('failed');
    expect(store.rows.get(SESSION_VIDEO)).toMatchObject({ status: 'failed', error_class: 'UpstreamUnavailable' });
  });
  it('stops at the per-run item limit', async () => {
    const store = newStore();
    const d = deps(store);
    await requestTranscript(program(), MP4_VIDEO, d);
    await requestTranscript(program(), SESSION_VIDEO, d);
    expect((await runTranscripts(d, { maxItems: 1, budgetMs: 60_000 })).processed).toEqual({ done: 1 });
    expect([...store.rows.values()].filter((r) => r.status === 'queued')).toHaveLength(1);
  });
});

describe('mediaPathOf', () => {
  it('resolves a media key inside the media root and refuses anything else', () => {
    expect(mediaPathOf(`media/${BRAND}/${'b'.repeat(64)}.mp4`)).toMatch(/b{64}\.mp4$/);
    expect(() => mediaPathOf('media/../../etc/passwd')).toThrow(TranscribeError);
  });
});
