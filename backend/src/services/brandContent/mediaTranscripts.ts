import { classInstant } from '../centralDate';
import { MEDIA_ROOT, isValidKey } from '../media/mediaStore';
import { WorkflowError } from '../content/contentWorkflowService';
import { TranscribeError } from '../hire/hireVideoTranscribe';
import { parseVtt, pickTranscriptFile } from '../zoom/zoomTranscripts';
import { chooseRecording, timing, waitForTranscript, weeklyLiveRoomId, type RoomRecording } from '../weeklyLive/handoff/handoffRules';
import path from 'path';
import { capStatus, recordUsage, sequelizeUsageStore, transcribeCostUsd, type UsageStore } from './aiUsage';
import { sequelizeProgramStore, type ProgramView } from './programStore';
import {
  MAX_TRANSCRIPT_ATTEMPTS, chooseProvider, durationOf, retryRefusal, segmentsFromVtt, segmentsFromWhisper, textOf,
  type ProviderConfig, type Segment, type TranscriptProvider, type TranscriptStatus,
} from './transcriptRules';
import { sequelizeTranscriptStore, type AssetFacts, type TranscriptPatch, type TranscriptRow, type TranscriptStore } from './transcriptStore';
import { providerConfig, whisperRunner, zoomSource, type WhisperRun, type ZoomSource } from './videoTranscriber';
import { VIDEO_MIME, VIDEO_TAG } from './videoLibrary';

/**
 * Brand video transcripts (BE5.2, BCE-11): one transcript per video, stored once and reused by clips and drafts.
 *
 * FLOW. Ali (or the BrandTranscripts cron, for linked Monday sessions) asks for a transcript; the request only
 * writes a queued row. The cron works queued rows one at a time, never inside an HTTP request, because a whisper
 * run on an hour of video takes minutes.
 *
 * FAILURE MODES HANDLED (each leaves a visible status and an error_class, never a silent gap):
 *  - provider not configured: needs_setup (ZoomNotConfigured / OpenAiNotConfigured); retry once it is set up.
 *  - a link that is not a session recording: unavailable (LinkNotTranscribable); never retried.
 *  - Zoom has no recording or no transcript yet: stays queued and is looked at again on the next run, until the
 *    Weekly Live handoff's limits (6 hours for a transcript, 48 hours for a recording), then failed.
 *  - Zoom or OpenAI errors, unreadable media, audio too long, an empty transcript: failed with the class.
 *  - the brand's daily AI cap: paused_cap before any whisper call; retry after the cap resets.
 *  - a run that dies mid-transcript: failStale marks it failed (Stale) on the next run, 45 minutes later.
 * A failed transcript is retried by hand, at most 3 attempts in all. Nothing retries forever.
 * NOT HANDLED: a class recorded from another host's room (not in the host listing) reads as "no recording".
 */
export const STALE_AFTER_MS = 45 * 60_000;
export const RUN_MAX_ITEMS = 5;
export const RUN_BUDGET_MS = 8 * 60_000;
export const SESSION_QUEUE_LIMIT = 20;

export interface TranscriptDeps {
  store: TranscriptStore;
  usage: UsageStore;
  programFor: (brandId: string) => Promise<ProgramView | null>;
  config: () => ProviderConfig;
  zoom: ZoomSource;
  whisper: WhisperRun;
  mediaPath: (storageKey: string) => string;
  now: () => Date;
}

/** The disk path of a stored media file, for ffmpeg. The key grammar keeps it inside MEDIA_ROOT. */
export function mediaPathOf(storageKey: string): string {
  if (!isValidKey(storageKey)) throw new TranscribeError('Not a media key', 'MediaError');
  return path.resolve(MEDIA_ROOT, storageKey.slice('media/'.length));
}

export const defaultTranscriptDeps = (): TranscriptDeps => ({
  store: sequelizeTranscriptStore,
  usage: sequelizeUsageStore,
  programFor: (b) => sequelizeProgramStore.getByBrand(b),
  config: providerConfig,
  zoom: zoomSource,
  whisper: whisperRunner(),
  mediaPath: mediaPathOf,
  now: () => new Date(),
});

export interface TranscriptState {
  video_id: string;
  provider: TranscriptProvider;
  status: TranscriptStatus;
  error_class: string | null;
  attempts: number;
  can_retry: boolean;
  duration_s: number | null;
}
export interface TranscriptView extends TranscriptState { segments: Segment[]; text: string }

export const stateOf = (r: TranscriptRow): TranscriptState => ({
  video_id: r.media_asset_id, provider: r.provider, status: r.status, error_class: r.error_class, attempts: r.attempts,
  can_retry: retryRefusal(r) === null, duration_s: r.duration_s,
});
const viewOf = (r: TranscriptRow): TranscriptView => ({ ...stateOf(r), segments: r.segments, text: r.text });

const isVideo = (a: AssetFacts): boolean =>
  (a.kind === 'file' && a.mime_type === VIDEO_MIME) || (a.kind === 'link' && a.tags.includes(VIDEO_TAG));

async function brandVideo(program: ProgramView, videoId: string, d: TranscriptDeps): Promise<AssetFacts> {
  const a = await d.store.asset(videoId);
  if (!a || a.brand_id !== program.brand_id || a.archived || !isVideo(a)) throw new WorkflowError('That video is not in this brand\'s library.', 404, 'VideoNotFound');
  return a;
}

const facts = (a: AssetFacts) => ({ kind: a.kind, mime_type: a.mime_type, has_file: Boolean(a.storage_key), live_session_id: a.live_session_id });

/** Queue a transcript for one video. A video that already has one gets it back unchanged (stored once). */
export async function requestTranscript(program: ProgramView, videoId: string, d: TranscriptDeps = defaultTranscriptDeps()): Promise<{ transcript: TranscriptView; already: boolean }> {
  const existing = await d.store.get(videoId);
  if (existing && existing.brand_id === program.brand_id) return { transcript: viewOf(existing), already: true };
  const a = await brandVideo(program, videoId, d);
  const choice = chooseProvider(facts(a), d.config());
  const { row, created } = await d.store.insert({
    brand_id: program.brand_id, media_asset_id: a.id, provider: choice.provider, status: choice.status, error_class: choice.error_class,
  });
  if (created) log('info', 'brand_transcript_requested', { brand_id: program.brand_id, video_id: a.id, provider: row.provider, status: row.status });
  return { transcript: viewOf(row), already: !created };
}

/** Run a failed, paused or not-yet-configured transcript again. needs_setup re-checks the provider first. */
export async function retryTranscript(program: ProgramView, videoId: string, d: TranscriptDeps = defaultTranscriptDeps()): Promise<TranscriptView> {
  const row = await d.store.get(videoId);
  if (!row || row.brand_id !== program.brand_id) throw new WorkflowError('This video has no transcript to retry.', 404, 'TranscriptNotFound');
  const refusal = retryRefusal(row);
  if (refusal) {
    const msg: Record<string, string> = {
      AlreadyDone: 'This video is already transcribed.', NotTranscribable: 'This link cannot be transcribed here.',
      AlreadyQueued: 'This transcript is already queued.', TooManyAttempts: `This transcript failed ${MAX_TRANSCRIPT_ATTEMPTS} times; it will not be retried.`,
    };
    throw new WorkflowError(msg[refusal], 409, refusal);
  }
  let patch: Omit<TranscriptPatch, 'status'> = { error_class: null };
  if (row.status === 'needs_setup') {
    const a = await brandVideo(program, videoId, d);
    const choice = chooseProvider(facts(a), d.config());
    if (choice.status !== 'queued') throw new WorkflowError('The transcription service is still not set up.', 409, choice.error_class);
    patch = { provider: choice.provider, error_class: null };
  }
  const queued = await d.store.requeue(row.id, ['failed', 'paused_cap', 'needs_setup'], patch);
  if (!queued) throw new WorkflowError('This transcript is already queued.', 409, 'AlreadyQueued');
  log('info', 'brand_transcript_retry', { brand_id: program.brand_id, video_id: videoId, attempts: queued.attempts });
  return viewOf(queued);
}

export async function getTranscript(program: ProgramView, videoId: string, d: TranscriptDeps = defaultTranscriptDeps()): Promise<TranscriptView | null> {
  const row = await d.store.get(videoId);
  return row && row.brand_id === program.brand_id ? viewOf(row) : null;
}

/** The status of every transcript in the brand's library, for the video list. */
export async function transcriptStates(program: ProgramView, d: Pick<TranscriptDeps, 'store'> = defaultTranscriptDeps()): Promise<TranscriptState[]> {
  return (await d.store.byBrand(program.brand_id)).map(stateOf);
}

type Outcome =
  | { kind: 'done'; segments: Segment[]; duration: number; costUsd: number; recordingStartedAt?: Date | null }
  | { kind: 'wait'; note: string }
  | { kind: 'failed' | 'needs_setup'; error_class: string }
  | { kind: 'paused_cap' };

type RecordingCache = Map<string, RoomRecording[]>;

const addDays = (isoDate: string, n: number): string => {
  const t = new Date(`${isoDate}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

async function zoomOutcome(a: AssetFacts, d: TranscriptDeps, cache: RecordingCache): Promise<Outcome> {
  if (!d.config().zoomConfigured) return { kind: 'needs_setup', error_class: 'ZoomNotConfigured' };
  const w = a.live_session_id ? await d.store.sessionWindow(a.live_session_id) : null;
  if (!w) return { kind: 'failed', error_class: 'SessionMissing' };
  const start = classInstant(w.session_date, w.start_time);
  const end = w.end_time ? classInstant(w.session_date, w.end_time) : new Date(start.getTime() + 60 * 60_000);
  const when = timing(d.now(), end);
  if (when === 'too_early') return { kind: 'wait', note: 'WaitingForClassEnd' };
  let recs = cache.get(w.session_date);
  if (!recs) { recs = await d.zoom.listRecordings(addDays(w.session_date, -1), addDays(w.session_date, 1)); cache.set(w.session_date, recs); }
  const rec = chooseRecording(recs, weeklyLiveRoomId(), start, end);
  if (!rec) return when === 'give_up' ? { kind: 'failed', error_class: 'NoZoomRecording' } : { kind: 'wait', note: 'WaitingForRecording' };
  const file = pickTranscriptFile(rec.files);
  if (!file) return waitForTranscript(d.now(), end, false) ? { kind: 'wait', note: 'WaitingForTranscript' } : { kind: 'failed', error_class: 'NoZoomTranscript' };
  const segments = segmentsFromVtt(parseVtt(await d.zoom.downloadVtt(file.file)));
  if (!segments.length) return { kind: 'failed', error_class: 'EmptyTranscript' };
  const recStart = Date.parse(rec.startTime);
  return { kind: 'done', segments, duration: durationOf(segments), costUsd: 0, recordingStartedAt: Number.isFinite(recStart) ? new Date(recStart) : null };
}

async function whisperOutcome(row: TranscriptRow, a: AssetFacts, d: TranscriptDeps): Promise<Outcome> {
  if (!d.config().openAiConfigured) return { kind: 'needs_setup', error_class: 'OpenAiNotConfigured' };
  if (!a.storage_key) return { kind: 'failed', error_class: 'MediaMissing' };
  const program = await d.programFor(row.brand_id);
  if (!program) return { kind: 'failed', error_class: 'ProgramMissing' };
  const cap = await capStatus(d.usage, row.brand_id, Number(program.fields.daily_ai_cap_usd ?? 5), d.now());
  if (cap.reached) return { kind: 'paused_cap' };
  const out = await d.whisper(d.mediaPath(a.storage_key));
  const segments = segmentsFromWhisper(out.segments);
  if (!segments.length) return { kind: 'failed', error_class: 'EmptyTranscript' };
  return { kind: 'done', segments, duration: out.duration, costUsd: transcribeCostUsd(out.duration) };
}

/** Works one claimed row to a stored end state. Never throws: every error becomes a failed row. */
export async function processTranscript(row: TranscriptRow, d: TranscriptDeps, cache: RecordingCache = new Map()): Promise<TranscriptStatus> {
  const started = Date.now();
  const ctx = { brand_id: row.brand_id, video_id: row.media_asset_id, provider: row.provider };
  let outcome: Outcome;
  try {
    const a = await d.store.asset(row.media_asset_id);
    if (!a || a.archived) outcome = { kind: 'failed', error_class: 'MediaMissing' };
    else if (row.provider === 'zoom_vtt') outcome = await zoomOutcome(a, d, cache);
    else if (row.provider === 'whisper') outcome = await whisperOutcome(row, a, d);
    else outcome = { kind: 'failed', error_class: 'NotTranscribable' };
  } catch (err) {
    outcome = { kind: 'failed', error_class: err instanceof TranscribeError ? err.error_class : 'UpstreamUnavailable' };
    log('error', 'brand_transcript_error', { ...ctx, message: (err as Error)?.message?.slice(0, 300) }, outcome.error_class);
  }
  try {
    if (outcome.kind === 'done') {
      if (outcome.costUsd > 0) await recordUsage(d.usage, row.brand_id, 'transcribe', outcome.costUsd, d.now());
      await d.store.save(row.id, { status: 'done', segments: outcome.segments, text: textOf(outcome.segments), duration_s: outcome.duration, error_class: null, attempts: row.attempts + 1, ...(outcome.recordingStartedAt !== undefined ? { recording_started_at: outcome.recordingStartedAt } : {}) });
    } else if (outcome.kind === 'wait') {
      await d.store.save(row.id, { status: 'queued', error_class: outcome.note });
    } else if (outcome.kind === 'paused_cap') {
      await d.store.save(row.id, { status: 'paused_cap', error_class: 'DailyCapReached' });
    } else {
      await d.store.save(row.id, { status: outcome.kind, error_class: outcome.error_class, attempts: outcome.kind === 'failed' ? row.attempts + 1 : row.attempts });
    }
  } catch (err) {
    log('error', 'brand_transcript_save_failed', { ...ctx, message: (err as Error)?.message?.slice(0, 300) }, 'DatabaseError');
    throw err;
  }
  const status: TranscriptStatus = outcome.kind === 'wait' ? 'queued' : outcome.kind;
  log(outcome.kind === 'failed' ? 'error' : 'info', 'brand_transcript_processed',
    { ...ctx, status, duration_ms: Date.now() - started }, 'error_class' in outcome ? outcome.error_class : undefined);
  return status;
}

export interface RunSummary { stale: number; queuedSessions: number; processed: Record<string, number> }

/** The BrandTranscripts cron: clear stale runs, queue new Monday sessions, then work queued rows one at a time. */
export async function runTranscripts(d: TranscriptDeps = defaultTranscriptDeps(), limits = { maxItems: RUN_MAX_ITEMS, budgetMs: RUN_BUDGET_MS }): Promise<RunSummary> {
  const runStart = d.now();
  const began = Date.now();
  const stale = await d.store.failStale(new Date(runStart.getTime() - STALE_AFTER_MS));
  let queuedSessions = 0;
  for (const v of await d.store.sessionVideosWithoutTranscript(SESSION_QUEUE_LIMIT)) {
    const choice = chooseProvider({ kind: 'link', mime_type: null, has_file: false, live_session_id: 'session' }, d.config());
    const { created } = await d.store.insert({ brand_id: v.brand_id, media_asset_id: v.media_asset_id, provider: choice.provider, status: choice.status, error_class: choice.error_class });
    if (created) queuedSessions += 1;
  }
  const processed: Record<string, number> = {};
  const cache: RecordingCache = new Map();
  const handled: string[] = [];
  for (let i = 0; i < limits.maxItems && Date.now() - began < limits.budgetMs; i += 1) {
    // Rows touched before this run began, minus the ones it already handled: a row put back to wait is not taken again.
    const row = await d.store.claimNext(runStart, handled);
    if (!row) break;
    handled.push(row.id);
    const status = await processTranscript(row, d, cache);
    processed[status] = (processed[status] ?? 0) + 1;
  }
  log('info', 'brand_transcripts_run', { stale, queued_sessions: queuedSessions, processed, duration_ms: Date.now() - began });
  return { stale, queuedSessions, processed };
}

function log(level: 'info' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, outcome: level === 'error' ? 'failure' : 'success',
    ...(errorClass ? { error_class: errorClass } : {}), context,
  }));
}
