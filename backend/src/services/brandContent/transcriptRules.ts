/**
 * Brand video transcripts (BE5.2), the pure rules: which provider a video gets, how a Zoom VTT or a whisper
 * response becomes timed segments, and which states can be retried. No I/O here, so every rule is unit-tested.
 *
 * Provider choice (M0 Q5 = A):
 *  - a linked Monday session recording (metadata.live_session_id) uses the Zoom VTT of that class;
 *  - an uploaded MP4 uses OpenAI whisper-1;
 *  - any other link (YouTube, a pasted URL) cannot be transcribed here and is marked unavailable, never guessed.
 * A provider with no credentials is "needs_setup", a visible state Ali can retry once it is configured.
 */
import type { VttCue } from '../zoom/zoomTranscripts';

export const TRANSCRIPT_STATUSES = ['queued', 'running', 'done', 'failed', 'needs_setup', 'unavailable', 'paused_cap'] as const;
export type TranscriptStatus = typeof TRANSCRIPT_STATUSES[number];
export const TRANSCRIPT_PROVIDERS = ['zoom_vtt', 'whisper', 'none'] as const;
export type TranscriptProvider = typeof TRANSCRIPT_PROVIDERS[number];

/** A failed transcript can be retried this many times in all, then it stays failed with its reason. */
export const MAX_TRANSCRIPT_ATTEMPTS = 3;
/** whisper-1 refuses a file over 25 MB; the extracted 48 kbps mono audio reaches that at about 69 minutes. */
export const WHISPER_MAX_BYTES = 25 * 1024 * 1024;

export interface Segment { readonly start_s: number; readonly end_s: number; readonly speaker: string | null; readonly text: string }

export interface VideoFacts {
  readonly kind: 'file' | 'link';
  readonly mime_type: string | null;
  readonly has_file: boolean;
  readonly live_session_id: string | null;
}
export interface ProviderConfig { readonly zoomConfigured: boolean; readonly openAiConfigured: boolean }

export type ProviderChoice =
  | { provider: 'zoom_vtt' | 'whisper'; status: 'queued'; error_class: null }
  | { provider: TranscriptProvider; status: 'needs_setup' | 'unavailable'; error_class: string };

export function chooseProvider(v: VideoFacts, cfg: ProviderConfig): ProviderChoice {
  if (v.live_session_id) {
    return cfg.zoomConfigured
      ? { provider: 'zoom_vtt', status: 'queued', error_class: null }
      : { provider: 'zoom_vtt', status: 'needs_setup', error_class: 'ZoomNotConfigured' };
  }
  if (v.kind === 'file' && v.mime_type === 'video/mp4' && v.has_file) {
    return cfg.openAiConfigured
      ? { provider: 'whisper', status: 'queued', error_class: null }
      : { provider: 'whisper', status: 'needs_setup', error_class: 'OpenAiNotConfigured' };
  }
  return { provider: 'none', status: 'unavailable', error_class: 'LinkNotTranscribable' };
}

export interface RetryState { readonly status: TranscriptStatus; readonly attempts: number }

/** Why a retry is refused, or null when it may run. A done transcript is reused, never redone. */
export function retryRefusal(t: RetryState): string | null {
  if (t.status === 'done') return 'AlreadyDone';
  if (t.status === 'unavailable') return 'NotTranscribable';
  if (t.status === 'queued' || t.status === 'running') return 'AlreadyQueued';
  if (t.status === 'failed' && t.attempts >= MAX_TRANSCRIPT_ATTEMPTS) return 'TooManyAttempts';
  return null;
}

/** "00:01:02.500" or "00:01:02,500" to seconds. NaN for anything else. */
export function vttSeconds(stamp: string): number {
  const m = /^(\d{2}):(\d{2}):(\d{2})[.,](\d{3})$/.exec(stamp.trim());
  if (!m) return Number.NaN;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

export function segmentsFromVtt(cues: readonly VttCue[]): Segment[] {
  const out: Segment[] = [];
  for (const c of cues) {
    const start = vttSeconds(c.start);
    const end = vttSeconds(c.end);
    const text = clean(c.text);
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    out.push({ start_s: start, end_s: end, speaker: c.speaker ? clean(c.speaker) : null, text });
  }
  return out;
}

export interface WhisperSegment { readonly start: number; readonly end: number; readonly text: string }

export function segmentsFromWhisper(segments: readonly WhisperSegment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of segments) {
    const text = clean(s.text);
    if (!text || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end < s.start || s.start < 0) continue;
    out.push({ start_s: Math.round(s.start * 100) / 100, end_s: Math.round(s.end * 100) / 100, speaker: null, text });
  }
  return out;
}

/** The plain text of a transcript, speaker-labeled where the source names speakers. */
export function textOf(segments: readonly Segment[]): string {
  return segments.map((s) => (s.speaker ? `${s.speaker}: ${s.text}` : s.text)).join('\n');
}

export const durationOf = (segments: readonly Segment[]): number =>
  segments.reduce((max, s) => Math.max(max, s.end_s), 0);
