import { transcribe as hireTranscribe, transcribeModel, TranscribeError } from '../hire/hireVideoTranscribe';
import { emitAiEvent } from '../aiEventService';
import { classifyError } from '../../utils/errorClassifier';
import { logConnect } from './connectLog';
import { dailyCapUsd, spentTodayUsd } from './connectSpend';

/**
 * noteTranscriber (SC5.3, R0_DESIGN_NOTE.md sections 4 and 8): Ali's private voice note, or a voice-only capture, to
 * text he can see and edit; and a typed note, cleaned. The words come from `transcribe` in hire/hireVideoTranscribe.ts,
 * the same path the brand ideas inbox uses (ideasInbox.ts:41).
 *
 * Cost: that transcriber builds its own OpenAI client, so no ai_events row is written for it. This module writes ONE
 * row per transcription attempt (workflow_id synapse_connect_voice): cost = minutes x the per-minute rate on success,
 * 0 on failure (a failed call is not billed). The daily cap (C6, connectSpend) is checked first with a reservation of
 * RESERVE_MINUTES; at the cap, or when spend cannot be read, there is no call and Ali gets a text box.
 *
 * Failure modes handled: cap reached / spend unknown (text box, no call); ffmpeg or the API fails, times out or returns
 * a bad shape (TranscribeError: the audio is kept, never deleted here, and Ali gets a text box with the reason);
 * an empty transcript (text box). Retries: the transcriber's own (2 SDK retries, 120 s timeout); none added here, Ali
 * is waiting and can type. Not handled here: storing the audio (SC5.1) or deleting it (SC7.7a clean-up).
 *
 * Privacy: the note text is returned to the admin caller only; this module has no route and logs no transcript text.
 */

export const VOICE_WORKFLOW_ID = 'synapse_connect_voice';
/** OpenAI's published whisper-1 rate, 0.006 dollars a minute (developers.openai.com/api/docs/models/whisper-1, checked 2026-12-28). */
export const DEFAULT_USD_PER_MINUTE = 0.006;
/** Reserved against the cap before a call: a voice note longer than this is unusual, and the real cost replaces it. */
export const RESERVE_MINUTES = 10;
export const MAX_TYPED_NOTE = 4000;

export function usdPerMinute(raw: string | undefined = process.env.SYNAPSE_CONNECT_TRANSCRIBE_USD_PER_MIN): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_USD_PER_MINUTE;
}

/** Cost of a transcription of :seconds at :rate, rounded to a hundredth of a cent. Pure. */
export function transcriptionCostUsd(seconds: number, rate: number = usdPerMinute()): number {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  return Math.round((s / 60) * rate * 10000) / 10000;
}

export type TextBoxReason = 'daily_cap' | 'spend_unknown' | 'transcription_failed' | 'empty_transcript';
export type NoteResult =
  | { kind: 'transcript'; text: string; seconds: number; editable: true }
  | { kind: 'text_box'; reason: TextBoxReason; audioKept: true };

export interface NoteTranscriberDeps {
  transcribe: (audioPath: string) => Promise<{ text: string; duration: number }>;
  spentToday: (reserveUsd: number) => Promise<number>;
  recordCost: (row: { outcome: 'success' | 'failure'; costUsd: number; seconds: number; durationMs: number; errorClass: string | null; correlationId: string }) => Promise<void>;
  capUsd: number;
  rate: number;
  now: () => number;
}

export function defaultNoteDeps(): NoteTranscriberDeps {
  return {
    transcribe: async (file) => { const t = await hireTranscribe(file); return { text: t.text, duration: t.duration }; },
    spentToday: (reserve) => spentTodayUsd(reserve),
    recordCost: (row) => emitAiEvent({
      event_type: 'transcription', outcome: row.outcome, workflow_id: VOICE_WORKFLOW_ID, trace_id: row.correlationId,
      external_system: 'openai', model: transcribeModel(), cost_usd: row.costUsd, duration_ms: row.durationMs,
      error_class: row.errorClass, metadata: { audio_seconds: row.seconds },
    }),
    capUsd: dailyCapUsd(),
    rate: usdPerMinute(),
    now: () => Date.now(),
  };
}

/** A typed note: whitespace tidied, capped at MAX_TYPED_NOTE characters; empty means no note. Pure. */
export function typedNote(raw: string | null | undefined): string | null {
  const v = (raw ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return v ? v.slice(0, MAX_TYPED_NOTE) : null;
}

/** One recorded note to editable text, or a text box with the reason. Writes exactly one cost row per call it makes. */
export async function transcribeNote(audioPath: string, correlationId: string, deps: NoteTranscriberDeps = defaultNoteDeps()): Promise<NoteResult> {
  const textBox = (reason: TextBoxReason, errorClass: string | null = null): NoteResult => {
    logConnect({ level: 'warn', event: 'synapse_connect_note_transcribed', correlationId, outcome: 'partial', errorClass: errorClass ?? undefined, context: { reason } });
    return { kind: 'text_box', reason, audioKept: true };
  };
  const reserve = transcriptionCostUsd(RESERVE_MINUTES * 60, deps.rate);
  try {
    if ((await deps.spentToday(reserve)) + reserve > deps.capUsd) {
      logConnect({ level: 'warn', event: 'synapse_connect_daily_cap_reached', correlationId, outcome: 'partial', context: { cap_usd: deps.capUsd, workflow: VOICE_WORKFLOW_ID } });
      return textBox('daily_cap');
    }
  } catch (err) {
    return textBox('spend_unknown', classifyError(err));
  }

  const started = deps.now();
  let t: { text: string; duration: number };
  try {
    t = await deps.transcribe(audioPath);
  } catch (err) {
    const errorClass = err instanceof TranscribeError ? err.error_class : classifyError(err);
    await deps.recordCost({ outcome: 'failure', costUsd: 0, seconds: 0, durationMs: deps.now() - started, errorClass, correlationId });
    return textBox('transcription_failed', errorClass);
  }
  const seconds = Number.isFinite(t.duration) && t.duration > 0 ? t.duration : 0;
  await deps.recordCost({ outcome: 'success', costUsd: transcriptionCostUsd(seconds, deps.rate), seconds, durationMs: deps.now() - started, errorClass: null, correlationId });
  const text = (t.text ?? '').trim();
  if (!text) return textBox('empty_transcript');
  logConnect({ level: 'info', event: 'synapse_connect_note_transcribed', correlationId, outcome: 'success', durationMs: deps.now() - started, context: { seconds, chars: text.length } });
  return { kind: 'transcript', text, seconds, editable: true };
}
