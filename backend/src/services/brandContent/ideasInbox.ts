/**
 * ideasInbox - Ali's ideas for the brand: typed, or spoken as a voice note (BE3.1, BCE-05/06).
 *
 * WHAT IT GUARANTEES
 *  - A typed idea is saved and is in the next list() (no queue, no job).
 *  - Duplicate capture is one idea: the same capture_id, or the same text within 10 s, returns the
 *    first idea with already=true. Captures for one brand run one at a time in this process, so two
 *    taps 1 ms apart cannot both pass the check (one backend process serves the API).
 *  - A dismissed idea never comes back: list() and suggestable() both exclude it, and dismissing
 *    again is a no-op.
 *  - A voice note is saved BEFORE transcription, so a failed or paused transcription loses nothing:
 *    the idea shows the failure (error class) and retry() runs it again, up to MAX_ATTEMPTS.
 *  - At the program's daily AI cap the note is still saved; transcription is marked paused_cap and
 *    retry() runs it once spend allows (the next Central day).
 *
 * FAILURE MODES HANDLED: transcription upstream errors (TranscribeError classes: MediaError,
 * RateLimitError, AuthError, UpstreamUnavailable, ContractViolation, ConfigError), an empty
 * transcript (EmptyTranscript), a missing note on retry (AudioMissing), an unreadable usage table
 * (fails closed, see aiUsage.ts). NOT HANDLED: the uploads volume full (the write throws, the route
 * answers 500, the idea row stays with transcription pending and can be retried or dismissed).
 */
import { TranscribeError, transcribe as hireTranscribe } from '../hire/hireVideoTranscribe';
import type { ProgramView } from './programStore';
import type { Actor } from '../content/contentWorkflowService';
import { capStatus, recordUsage, sequelizeUsageStore, transcribeCostUsd, type UsageStore } from './aiUsage';
import {
  diskAudioStore, sequelizeIdeaStore, type AudioStore, type IdeaMeta, type IdeaRow, type IdeaState, type IdeaStore, type SixRole, type Transcription,
} from './ideaStore';

export const DUPLICATE_WINDOW_MS = 10_000;
export const MAX_ATTEMPTS = 5;
export const LIST_LIMIT = 100;
const INBOX_STATES: readonly IdeaState[] = ['new', 'planned'];

export type Transcriber = (file: string) => Promise<{ text: string; duration: number }>;

export interface InboxDeps { ideas: IdeaStore; usage: UsageStore; audio: AudioStore; transcribe: Transcriber; now: () => Date }

export const defaultInboxDeps = (): InboxDeps => ({
  ideas: sequelizeIdeaStore, usage: sequelizeUsageStore, audio: diskAudioStore(),
  transcribe: async (file) => { const t = await hireTranscribe(file); return { text: t.text, duration: t.duration }; },
  now: () => new Date(),
});

/** A refusal the routes answer with `status` and `error_class`. */
export class IdeaError extends Error {
  constructor(readonly status: number, readonly errorClass: string, message: string) { super(message); this.name = 'IdeaError'; }
}

export interface IdeaView {
  id: string; title: string; body: string; source: string; source_ref: string | null; pillar: string | null; state: IdeaState;
  created_at: string; transcription: Transcription | null; note: boolean;
}
export interface CaptureResult { idea: IdeaView; already: boolean }

export const view = (r: IdeaRow): IdeaView => ({
  id: r.id, title: r.title, body: r.body, source: r.meta.source, source_ref: r.meta.source_ref, pillar: r.meta.pillar, state: r.meta.state,
  created_at: r.created_at.toISOString(), transcription: r.meta.transcription, note: r.meta.note,
});

/** First line, trimmed to 120 characters: the idea's title. */
export function titleOf(text: string): string {
  const line = text.trim().split(/\r?\n/)[0].trim();
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
}

const locks = new Map<string, Promise<unknown>>();
/** Runs `fn` after every earlier capture for the same brand has finished. */
function serialized<T>(brandId: string, fn: () => Promise<T>): Promise<T> {
  const prior = locks.get(brandId) ?? Promise.resolve();
  const next = prior.then(fn, fn);
  const settled = next.then(() => undefined, () => undefined);
  locks.set(brandId, settled);
  void settled.then(() => { if (locks.get(brandId) === settled) locks.delete(brandId); });
  return next;
}

const baseMeta = (source: IdeaMeta['source'], pillar: string | null, captureId: string | null): IdeaMeta => ({
  source, source_ref: null, pillar, state: 'new', capture_id: captureId, audio_key: null, transcription: null, note: false,
});

async function existingCapture(d: InboxDeps, brandId: string, captureId: string | null, body: string | null): Promise<IdeaRow | null> {
  if (captureId) { const hit = await d.ideas.findByCapture(brandId, captureId); if (hit) return hit; }
  if (body) return d.ideas.findSameText(brandId, body, new Date(d.now().getTime() - DUPLICATE_WINDOW_MS));
  return null;
}

export interface TextCapture { text: string; pillar?: string | null; capture_id?: string | null }

export async function captureText(program: ProgramView, actor: Actor, input: TextCapture, d: InboxDeps = defaultInboxDeps()): Promise<CaptureResult> {
  const body = input.text.trim();
  if (!body) throw new IdeaError(400, 'ValidationError', 'An idea needs some text');
  return serialized(program.brand_id, async () => {
    const hit = await existingCapture(d, program.brand_id, input.capture_id ?? null, body);
    if (hit) return { idea: view(hit), already: true };
    const row = await d.ideas.create({
      tenant_id: program.tenant_id, brand_id: program.brand_id, title: titleOf(body), body, actor_admin_id: actor.adminId ?? null,
      meta: baseMeta('typed', input.pillar ?? null, input.capture_id ?? null),
    });
    log('info', 'brand_idea_captured', { brand_id: program.brand_id, idea_id: row.id, source: 'typed' });
    return { idea: view(row), already: false };
  });
}

export interface VoiceCapture { bytes: Buffer; ext: string; pillar?: string | null; capture_id?: string | null }

/** Saves the note under the brand's capture lock, then transcribes OUTSIDE it (a transcription can take minutes). */
export async function captureVoice(program: ProgramView, actor: Actor, input: VoiceCapture, d: InboxDeps = defaultInboxDeps()): Promise<CaptureResult> {
  if (!input.bytes.length) throw new IdeaError(400, 'ValidationError', 'The voice note is empty');
  const saved = await serialized(program.brand_id, async (): Promise<CaptureResult | IdeaRow> => {
    const hit = await existingCapture(d, program.brand_id, input.capture_id ?? null, null);
    if (hit) return { idea: view(hit), already: true };
    const meta: IdeaMeta = { ...baseMeta('voice', input.pillar ?? null, input.capture_id ?? null), transcription: transcription('pending', null, 0, d) };
    const row = await d.ideas.create({
      tenant_id: program.tenant_id, brand_id: program.brand_id, title: 'Voice note (transcribing)', body: '', actor_admin_id: actor.adminId ?? null, meta,
    });
    const key = await d.audio.save(row.id, input.bytes, input.ext);
    log('info', 'brand_idea_captured', { brand_id: program.brand_id, idea_id: row.id, source: 'voice', bytes: input.bytes.length });
    return d.ideas.update(program.brand_id, row.id, { meta: { ...meta, audio_key: key } });
  });
  if ('already' in saved) return saved;
  return { idea: view(await transcribeIdea(program, saved, d)), already: false };
}

/** Runs a failed or paused transcription again. */
export function retryTranscription(program: ProgramView, ideaId: string, d: InboxDeps = defaultInboxDeps()): Promise<IdeaView> {
  // One retry per idea at a time: a double tap re-reads the state and gets NothingToRetry instead of paying twice.
  return serialized(`retry:${ideaId}`, () => retryOnce(program, ideaId, d));
}

async function retryOnce(program: ProgramView, ideaId: string, d: InboxDeps): Promise<IdeaView> {
  const row = await mustGet(program.brand_id, ideaId, d);
  const t = row.meta.transcription;
  if (row.meta.source !== 'voice' || !t || (t.status !== 'failed' && t.status !== 'paused_cap')) {
    throw new IdeaError(409, 'NothingToRetry', 'This idea has no failed or paused transcription');
  }
  if (t.attempts >= MAX_ATTEMPTS) throw new IdeaError(409, 'TooManyAttempts', `Transcription failed ${t.attempts} times; dismiss this note and record it again`);
  return view(await transcribeIdea(program, row, d));
}

export async function dismissIdea(program: ProgramView, ideaId: string, d: InboxDeps = defaultInboxDeps()): Promise<CaptureResult> {
  const row = await mustGet(program.brand_id, ideaId, d);
  if (row.meta.state === 'dismissed') return { idea: view(row), already: true };
  if (row.meta.audio_key) await d.audio.remove(row.meta.audio_key);
  const updated = await d.ideas.update(program.brand_id, ideaId, { meta: { ...row.meta, state: 'dismissed', audio_key: null } });
  log('info', 'brand_idea_dismissed', { brand_id: program.brand_id, idea_id: ideaId });
  return { idea: view(updated), already: false };
}

/** The inbox: new and planned ideas, newest first. Dismissed and used ideas are not listed. */
export async function listIdeas(brandId: string, d: InboxDeps = defaultInboxDeps()): Promise<IdeaView[]> {
  return (await d.ideas.list(brandId, INBOX_STATES, LIST_LIMIT)).map(view);
}

/** What the planner (BE3.3) may use: only 'new' ideas with text, never a note. A dismissed idea is never here. */
export async function suggestableIdeas(brandId: string, d: InboxDeps = defaultInboxDeps()): Promise<IdeaView[]> {
  return (await suggestableIdeaRows(brandId, d)).map(view);
}

/** The same ideas as suggestableIdeas, with their stored meta (the planner reads six_role; the API view does not carry it). */
export async function suggestableIdeaRows(brandId: string, d: InboxDeps = defaultInboxDeps()): Promise<IdeaRow[]> {
  return (await d.ideas.list(brandId, ['new'], LIST_LIMIT)).filter((r) => !r.meta.note && r.body.trim().length > 0);
}

export interface SourcedIdea { source: 'monday_session' | 'shipped_work' | 'backlog'; source_ref: string; title: string; body: string; pillar?: string | null; note?: boolean; six_role?: SixRole | null }

/**
 * An idea made from a source (BE3.2), keyed on (brand, source_ref). Idempotent in every state: if the key
 * exists - even dismissed - nothing is written and already=true, so a re-run never duplicates and a
 * dismissed idea never comes back. Serialized per brand with the captures.
 */
export function createSourcedIdea(program: ProgramView, actor: Actor, input: SourcedIdea, d: InboxDeps = defaultInboxDeps()): Promise<CaptureResult> {
  return serialized(program.brand_id, async () => {
    const hit = await d.ideas.findBySourceRef(program.brand_id, input.source_ref);
    if (hit) return { idea: view(hit), already: true };
    const row = await d.ideas.create({
      tenant_id: program.tenant_id, brand_id: program.brand_id, title: titleOf(input.title) || 'Idea', body: input.body.trim(), actor_admin_id: actor.adminId ?? null,
      meta: { ...baseMeta(input.source, input.pillar ?? null, null), source_ref: input.source_ref, note: input.note === true, six_role: input.six_role ?? null },
    });
    log('info', 'brand_idea_sourced', { brand_id: program.brand_id, idea_id: row.id, source: input.source, source_ref: input.source_ref, note: input.note === true });
    return { idea: view(row), already: false };
  });
}

async function mustGet(brandId: string, id: string, d: InboxDeps): Promise<IdeaRow> {
  const row = await d.ideas.get(brandId, id);
  if (!row) throw new IdeaError(404, 'NoSuchIdea', 'No such idea for this brand');
  return row;
}

function transcription(status: Transcription['status'], errorClass: string | null, attempts: number, d: InboxDeps): Transcription {
  return { status, error_class: errorClass, attempts, updated_at: d.now().toISOString() };
}

async function transcribeIdea(program: ProgramView, row: IdeaRow, d: InboxDeps): Promise<IdeaRow> {
  const attempts = row.meta.transcription?.attempts ?? 0;
  // The result is merged into a FRESH read of the idea, not the one read before the transcription call (seconds long):
  // writing back the old metadata would undo a dismiss made meanwhile and restore an audio key whose file it removed.
  // Same defect class as the approval door's talent-review save (Release 4 pre-deploy audit, pair 6).
  const set = async (t: Transcription, extra: { title?: string; body?: string; audio_key?: string | null } = {}) => {
    const now = (await d.ideas.get(program.brand_id, row.id)) ?? row;
    return d.ideas.update(program.brand_id, row.id, {
      title: extra.title, body: extra.body,
      meta: { ...now.meta, transcription: t, audio_key: extra.audio_key === undefined ? now.meta.audio_key : extra.audio_key },
    });
  };

  const cap = await capStatus(d.usage, program.brand_id, Number(program.fields.daily_ai_cap_usd ?? 5), d.now());
  if (cap.reached) {
    log('info', 'brand_idea_transcription_paused', { brand_id: program.brand_id, idea_id: row.id, spent_usd: cap.spentUsd, cap_usd: cap.capUsd });
    return set(transcription('paused_cap', 'DailyCapReached', attempts, d), { title: 'Voice note (transcription paused: daily AI cap reached)' });
  }
  const file = row.meta.audio_key ? await d.audio.pathOf(row.meta.audio_key) : null;
  if (!file) return set(transcription('failed', 'AudioMissing', attempts + 1, d), { title: 'Voice note (audio missing: record it again)' });

  const started = Date.now();
  try {
    const out = await d.transcribe(file);
    await recordUsage(d.usage, program.brand_id, 'transcribe', transcribeCostUsd(out.duration), d.now());
    const text = out.text.trim();
    if (!text) return set(transcription('failed', 'EmptyTranscript', attempts + 1, d), { title: 'Voice note (no speech heard)' });
    if (row.meta.audio_key) await d.audio.remove(row.meta.audio_key);
    log('info', 'brand_idea_transcribed', { brand_id: program.brand_id, idea_id: row.id, duration_ms: Date.now() - started, seconds: out.duration });
    return set(transcription('done', null, attempts + 1, d), { title: titleOf(text), body: text, audio_key: null });
  } catch (err) {
    const errorClass = err instanceof TranscribeError ? err.error_class : 'UpstreamUnavailable';
    log('error', 'brand_idea_transcription_failed', { brand_id: program.brand_id, idea_id: row.id, duration_ms: Date.now() - started, message: (err as Error)?.message }, errorClass);
    return set(transcription('failed', errorClass, attempts + 1, d), { title: 'Voice note (transcription failed: retry)' });
  }
}

function log(level: 'info' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, outcome: level === 'error' ? 'failure' : 'success',
    ...(errorClass ? { error_class: errorClass } : {}), context,
  }));
}
