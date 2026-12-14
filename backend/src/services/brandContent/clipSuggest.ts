import { WorkflowError } from '../content/contentWorkflowService';
import { COMPOSER_DRAFT_MODEL, COMPOSER_DRAFT_TIMEOUT_MS } from '../content/composerDraftService';
import { getInstrumentedOpenAI } from '../openaiInstrumented';
import { listMoments } from '../weeklyLive/moments/moments';
import { computeCostUsd } from '../../utils/aiCost';
import { capStatus, recordUsage, sequelizeUsageStore, type UsageStore } from './aiUsage';
import {
  CLIP_PROMPT_VERSION, ClipResponseSchema, adjustRefusal, buildClipSpec, clipPromptMessages, confidenceOf, mediaStateOf,
  momentOffsets, normalizeClips, type ClipSpec, type MediaState, type MomentInput, type ProduceStatus,
} from './clipRules';
import { sqlClipStore, type ClipRow, type ClipStore, type DerivedAsset, type SourceFacts } from './clipStore';
import type { ProgramView } from './programStore';
import { sequelizeTranscriptStore, type TranscriptRow, type TranscriptStore } from './transcriptStore';

/**
 * Clip suggestions and review (BE5.3, BCE-12 and BCE-13).
 *
 * suggestClips: needs a finished transcript. Asks the AI once for up to 5 windows, using the marked moments of the
 * Monday session when there are any (otherwise confidence is 'lower'), normalizes them (clipRules.normalizeClips:
 * always inside the source, 30 to 90 seconds) and stores them. IDEMPOTENT: a video that already has suggestions
 * returns them without calling the AI again, and the unique window key makes a concurrent second run insert nothing.
 * The daily AI cap is checked first and the spend recorded after (kind 'draft').
 *
 * Review: adjust (only while suggested, only to a valid window), dismiss, accept. Accept makes the clip a DERIVED
 * media asset (derived_from_id = the source) plus a clip spec. With the cutter off (M0 Q6 default) the spec is the
 * output and the clip needs media; with it on, a file source is queued for clipProduce. A link source is never cut.
 * An uncut clip's asset is refused as an attachment (mediaAssetService, ClipNeedsMedia), so it cannot publish the
 * whole source by mistake.
 *
 * Failure modes: the AI call times out (COMPOSER_DRAFT_TIMEOUT_MS, 1 capped retry) or answers the wrong shape:
 * a 502 WorkflowError (UpstreamUnavailable or ContractViolation), nothing stored, safe to press again.
 */
export interface ClipDeps {
  store: ClipStore;
  transcripts: Pick<TranscriptStore, 'get'>;
  usage: UsageStore;
  moments: (liveSessionId: string) => Promise<MomentInput[]>;
  ai: (messages: ReturnType<typeof clipPromptMessages>) => Promise<{ text: string; model: string; promptTokens: number; completionTokens: number }>;
  now: () => Date;
}

async function openAiClips(messages: ReturnType<typeof clipPromptMessages>) {
  const client = getInstrumentedOpenAI({ workflow_id: 'brand_content_clips', prompt_version: CLIP_PROMPT_VERSION }, { timeout: COMPOSER_DRAFT_TIMEOUT_MS, maxRetries: 1 });
  const res = await client.chat.completions.create({ model: COMPOSER_DRAFT_MODEL, temperature: 0.3, response_format: { type: 'json_object' }, messages });
  return { text: res.choices[0]?.message?.content ?? '', model: res.model ?? COMPOSER_DRAFT_MODEL, promptTokens: res.usage?.prompt_tokens ?? 0, completionTokens: res.usage?.completion_tokens ?? 0 };
}

export const defaultClipDeps = (): ClipDeps => ({
  store: sqlClipStore,
  transcripts: sequelizeTranscriptStore,
  usage: sequelizeUsageStore,
  moments: async (sid) => (await listMoments(sid, 200)).map((m) => ({ at: m.at, kind: m.kind, note: m.note, slideTitle: m.slideTitle })),
  ai: openAiClips,
  now: () => new Date(),
});

export interface ClipView {
  id: string;
  source_id: string;
  start_ms: number;
  end_ms: number;
  hook: string;
  problem: string;
  confidence: 'normal' | 'lower';
  status: 'suggested' | 'accepted' | 'dismissed';
  derived_asset_id: string | null;
  produce_status: ProduceStatus | null;
  produce_error: string | null;
  media: MediaState;
  spec: ClipSpec | null;
  excerpt: string;
}

const EXCERPT_MAX = 280;

function excerptOf(row: Pick<ClipRow, 'start_ms' | 'end_ms'>, t: TranscriptRow | null): string {
  if (!t) return '';
  const text = t.segments
    .filter((s) => s.end_s * 1000 > row.start_ms && s.start_s * 1000 < row.end_ms)
    .map((s) => s.text.trim()).join(' ');
  return text.length > EXCERPT_MAX ? `${text.slice(0, EXCERPT_MAX - 1)}…` : text;
}

export const clipViewOf = (row: ClipRow, t: TranscriptRow | null): ClipView => ({
  id: row.id, source_id: row.source_asset_id, start_ms: row.start_ms, end_ms: row.end_ms, hook: row.hook, problem: row.problem,
  confidence: row.confidence, status: row.status, derived_asset_id: row.derived_asset_id, produce_status: row.produce_status,
  produce_error: row.produce_error, media: mediaStateOf(row.produce_status), spec: row.spec, excerpt: excerptOf(row, t),
});

async function sourceVideo(program: ProgramView, videoId: string, d: ClipDeps): Promise<SourceFacts> {
  const src = await d.store.source(program.brand_id, videoId);
  if (!src || !src.is_video || src.archived) throw new WorkflowError('That video is not in this brand\'s library.', 404, 'VideoNotFound');
  return src;
}

async function doneTranscript(videoId: string, brandId: string, d: ClipDeps): Promise<TranscriptRow> {
  const t = await d.transcripts.get(videoId);
  if (!t || t.brand_id !== brandId || t.status !== 'done' || !t.segments.length || !t.duration_s) {
    throw new WorkflowError('Clips need a finished transcript first. Transcribe the video, then suggest clips.', 409, 'TranscriptNotReady');
  }
  return t;
}

export async function listClips(program: ProgramView, videoId: string, d: ClipDeps = defaultClipDeps()): Promise<ClipView[]> {
  await sourceVideo(program, videoId, d);
  const t = await d.transcripts.get(videoId);
  return (await d.store.listBySource(program.brand_id, videoId)).map((r) => clipViewOf(r, t));
}

export async function suggestClips(program: ProgramView, videoId: string, d: ClipDeps = defaultClipDeps()): Promise<{ clips: ClipView[]; already: boolean }> {
  const src = await sourceVideo(program, videoId, d);
  const t = await doneTranscript(videoId, program.brand_id, d);
  const existing = await d.store.listBySource(program.brand_id, videoId);
  if (existing.length) return { clips: existing.map((r) => clipViewOf(r, t)), already: true };

  const cap = await capStatus(d.usage, program.brand_id, Number(program.fields.daily_ai_cap_usd ?? 5), d.now());
  if (cap.reached) throw new WorkflowError('The brand\'s daily AI limit is reached. Suggest clips again tomorrow.', 409, 'DailyCapReached');

  const durationMs = Math.round(Number(t.duration_s) * 1000);
  const marks = src.live_session_id ? momentOffsets(await d.moments(src.live_session_id), t.recording_started_at, durationMs) : [];
  let out: Awaited<ReturnType<ClipDeps['ai']>>;
  try {
    out = await d.ai(clipPromptMessages(t.segments, marks, durationMs));
  } catch (err) {
    log('error', 'brand_clip_suggest_failed', { brand_id: program.brand_id, video_id: videoId, message: (err as Error)?.message?.slice(0, 200) }, 'UpstreamUnavailable');
    throw new WorkflowError('The clip suggester did not answer. Try again in a minute.', 502, 'UpstreamUnavailable');
  }
  await recordUsage(d.usage, program.brand_id, 'draft', computeCostUsd(out.model, out.promptTokens, out.completionTokens) ?? 0, d.now());
  let parsed: ReturnType<typeof ClipResponseSchema.safeParse>;
  try {
    parsed = ClipResponseSchema.safeParse(JSON.parse(out.text));
  } catch {
    parsed = ClipResponseSchema.safeParse(null);
  }
  if (!parsed.success) {
    log('error', 'brand_clip_suggest_bad_shape', { brand_id: program.brand_id, video_id: videoId }, 'ContractViolation');
    throw new WorkflowError('The clip suggester answered in an unexpected shape. Try again.', 502, 'ContractViolation');
  }
  const windows = normalizeClips(parsed.data.clips, t.segments, durationMs);
  const confidence = confidenceOf(marks);
  await d.store.insertMany(windows.map((w) => ({ ...w, brand_id: program.brand_id, source_asset_id: videoId, confidence })));
  log('info', 'brand_clips_suggested', { brand_id: program.brand_id, video_id: videoId, proposed: parsed.data.clips.length, kept: windows.length, confidence });
  return { clips: (await d.store.listBySource(program.brand_id, videoId)).map((r) => clipViewOf(r, t)), already: false };
}

async function clipOf(program: ProgramView, clipId: string, d: ClipDeps): Promise<ClipRow> {
  const row = await d.store.get(program.brand_id, clipId);
  if (!row) throw new WorkflowError('That clip is not in this brand\'s library.', 404, 'ClipNotFound');
  return row;
}

const decided = (row: ClipRow) => new WorkflowError(`This clip is already ${row.status}.`, 409, 'ClipAlreadyDecided');

export async function adjustClip(program: ProgramView, clipId: string, startMs: number, endMs: number, d: ClipDeps = defaultClipDeps()): Promise<ClipView> {
  const row = await clipOf(program, clipId, d);
  if (row.status !== 'suggested') throw decided(row);
  const t = await doneTranscript(row.source_asset_id, program.brand_id, d);
  const refusal = adjustRefusal(startMs, endMs, Math.round(Number(t.duration_s) * 1000));
  if (refusal) throw new WorkflowError(refusal, 400, 'ValidationError');
  let updated: ClipRow | null;
  try {
    updated = await d.store.adjust(program.brand_id, clipId, startMs, endMs);
  } catch (err) {
    if ((err as { name?: string })?.name === 'SequelizeUniqueConstraintError') throw new WorkflowError('Another clip already covers exactly that window.', 409, 'ClipWindowTaken');
    throw err;
  }
  if (!updated) throw decided(await clipOf(program, clipId, d));
  return clipViewOf(updated, t);
}

export async function dismissClip(program: ProgramView, clipId: string, d: ClipDeps = defaultClipDeps()): Promise<ClipView> {
  const row = await clipOf(program, clipId, d);
  if (row.status === 'dismissed') return clipViewOf(row, null);
  const updated = await d.store.dismiss(program.brand_id, clipId);
  if (!updated) throw decided(await clipOf(program, clipId, d));
  log('info', 'brand_clip_dismissed', { brand_id: program.brand_id, clip_id: clipId });
  return clipViewOf(updated, null);
}

/** A media fragment on a link: the clip's window of the same video. Any existing fragment is replaced. */
export function clipLink(url: string, startMs: number, endMs: number): string {
  return `${url.split('#')[0]}#t=${startMs / 1000},${endMs / 1000}`;
}

/** The derived asset and first production state for an accepted clip. Pure, so it is tested without a database. */
export function derivedFor(row: ClipRow, src: SourceFacts, spec: ClipSpec, cutterEnabled: boolean): { asset: DerivedAsset; produce: ProduceStatus } {
  const clipMeta = { suggestion_id: row.id, start_ms: row.start_ms, end_ms: row.end_ms, spec_only: true, hook: row.hook, problem: row.problem };
  const name = `${src.title ?? 'Video'} (clip ${spec.source_start}-${spec.source_end})`;
  if (src.kind === 'link' || !src.storage_key) {
    return {
      asset: { kind: 'link', storage_key: null, source_url: clipLink(src.source_url ?? '', row.start_ms, row.end_ms), mime_type: 'text/uri-list',
        original_filename: name, alt_text: row.hook, tags: ['clip'], metadata: { clip: clipMeta } },
      produce: 'spec_only',
    };
  }
  return {
    asset: { kind: 'file', storage_key: src.storage_key, source_url: null, mime_type: src.mime_type, original_filename: name,
      alt_text: row.hook, tags: ['clip'], metadata: { clip: clipMeta } },
    produce: cutterEnabled ? 'queued' : 'spec_only',
  };
}

export async function acceptClip(program: ProgramView, clipId: string, uploadedBy: string | null, d: ClipDeps = defaultClipDeps()): Promise<{ clip: ClipView; already: boolean }> {
  const row = await clipOf(program, clipId, d);
  if (row.status === 'dismissed') throw decided(row);
  const t = await d.transcripts.get(row.source_asset_id);
  const cutterEnabled = program.fields.clip_cutter_enabled === true;
  const res = await d.store.accept(program.brand_id, clipId, (locked, src) => {
    const spec = buildClipSpec(locked, t?.segments ?? []);
    return { ...derivedFor(locked, src, spec, cutterEnabled), spec };
  }, uploadedBy);
  if (!res) throw new WorkflowError('That clip is not in this brand\'s library.', 404, 'ClipNotFound');
  if (res.row.status !== 'accepted') throw decided(res.row);
  if (!res.already) log('info', 'brand_clip_accepted', { brand_id: program.brand_id, clip_id: clipId, derived_asset_id: res.row.derived_asset_id, produce: res.row.produce_status });
  return { clip: clipViewOf(res.row, t), already: res.already };
}

function log(level: 'info' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, outcome: level === 'error' ? 'failure' : 'success',
    ...(errorClass ? { error_class: errorClass } : {}), context,
  }));
}
