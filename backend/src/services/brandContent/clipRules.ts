import { z } from 'zod';
import { getProviderCapabilities } from '../publishing/providerCapabilities';
import type { Segment } from './transcriptRules';

/**
 * Clip rules (BE5.3, BCE-12 and BCE-13): pure, no I/O.
 *
 * A suggestion the AI proposes is a wish, not a clip. `normalizeClips` turns the wishes into windows that are
 * always inside the source (0 <= start < end <= duration), always 30 to 90 seconds, snapped to transcript segment
 * boundaries where that keeps them in range, never overlapping each other, and at most MAX_SUGGESTIONS. Anything
 * that cannot be made to satisfy those invariants is DROPPED, never stretched past the source: the last step is a
 * filter on the invariants themselves, so no earlier step can leak an out-of-range window.
 *
 * Confidence is 'lower' when the session has no marked moments to anchor the picks (the transcript alone).
 *
 * A clip spec is what a producer needs to cut it by hand: timestamps, captions relative to the clip start, the
 * spoken script, the hook and the business problem. With the cutter off (M0 Q6 default) the spec is the output
 * and the clip's media state stays "needs_media"; only a cut MP4 that passes LinkedIn's video limits is "ready".
 */
export const CLIP_MIN_MS = 30_000;
export const CLIP_MAX_MS = 90_000;
export const MAX_SUGGESTIONS = 5;
export const HOOK_MAX = 200;
export const PROBLEM_MAX = 300;
export const TRANSCRIPT_PROMPT_CHARS = 14_000;

export type ClipConfidence = 'normal' | 'lower';
export type ClipStatus = 'suggested' | 'accepted' | 'dismissed';
export type ProduceStatus = 'spec_only' | 'queued' | 'cutting' | 'cut' | 'failed';
export type MediaState = 'needs_media' | 'ready';

export interface ClipWindow { readonly start_ms: number; readonly end_ms: number; readonly hook: string; readonly problem: string }
export interface MomentMark { readonly offset_ms: number; readonly label: string }
export interface MomentInput { readonly at: string; readonly kind: string; readonly note: string | null; readonly slideTitle: string | null }

/** The AI's answer. Seconds, because that is how the transcript lines are shown to it. */
export const ClipResponseSchema = z.object({
  clips: z.array(z.object({
    start_s: z.number(),
    end_s: z.number(),
    hook: z.string(),
    problem: z.string(),
  })).max(20),
});
export type ClipResponse = z.infer<typeof ClipResponseSchema>;

const clean = (s: string, max: number): string => s.replace(/\s+/g, ' ').trim().slice(0, max);

/** True when the window satisfies every invariant. The single source of truth for "a valid clip". */
export function isValidWindow(w: { start_ms: number; end_ms: number }, durationMs: number): boolean {
  const len = w.end_ms - w.start_ms;
  return Number.isInteger(w.start_ms) && Number.isInteger(w.end_ms)
    && w.start_ms >= 0 && w.end_ms <= durationMs && len >= CLIP_MIN_MS && len <= CLIP_MAX_MS;
}

/** Start moves back to the start of the segment it falls in; end moves forward to its segment's end, if that stays legal. */
function snap(startMs: number, endMs: number, segments: readonly Segment[], durationMs: number): [number, number] {
  let start = startMs;
  let end = endMs;
  const sIn = segments.find((s) => s.start_s * 1000 <= startMs && startMs < s.end_s * 1000);
  if (sIn) start = Math.round(sIn.start_s * 1000);
  const eIn = segments.find((s) => s.start_s * 1000 < endMs && endMs <= s.end_s * 1000);
  if (eIn) {
    const snapped = Math.round(eIn.end_s * 1000);
    if (snapped - start <= CLIP_MAX_MS && snapped <= durationMs) end = snapped;
  }
  return [start, end];
}

/** Fit a length into 30 to 90 seconds without leaving the source; returns null when the source is too short. */
function fit(startMs: number, endMs: number, durationMs: number): [number, number] | null {
  if (durationMs < CLIP_MIN_MS) return null;
  let start = Math.max(0, Math.min(startMs, durationMs));
  let end = Math.max(0, Math.min(endMs, durationMs));
  if (end - start > CLIP_MAX_MS) end = start + CLIP_MAX_MS;
  if (end - start < CLIP_MIN_MS) {
    end = Math.min(durationMs, start + CLIP_MIN_MS);
    if (end - start < CLIP_MIN_MS) start = end - CLIP_MIN_MS;
  }
  return [start, end];
}

const overlaps = (a: { start_ms: number; end_ms: number }, b: { start_ms: number; end_ms: number }) =>
  a.start_ms < b.end_ms && b.start_ms < a.end_ms;

/** Wishes in, valid non-overlapping windows out, in the AI's order (its best first). */
export function normalizeClips(raw: ClipResponse['clips'], segments: readonly Segment[], durationMs: number): ClipWindow[] {
  const out: ClipWindow[] = [];
  for (const c of raw) {
    if (out.length >= MAX_SUGGESTIONS) break;
    const hook = clean(c.hook, HOOK_MAX);
    const problem = clean(c.problem, PROBLEM_MAX);
    if (!hook || !problem || !Number.isFinite(c.start_s) || !Number.isFinite(c.end_s) || c.end_s <= c.start_s) continue;
    const [s0, e0] = snap(Math.round(c.start_s * 1000), Math.round(c.end_s * 1000), segments, durationMs);
    const fitted = fit(s0, e0, durationMs);
    if (!fitted) continue;
    const w = { start_ms: Math.round(fitted[0]), end_ms: Math.round(fitted[1]), hook, problem };
    if (!isValidWindow(w, durationMs) || out.some((o) => overlaps(o, w))) continue;
    out.push(w);
  }
  return out;
}

/** An adjust from review: refused (null) unless the new window is itself valid. Never silently fitted. */
export function adjustRefusal(startMs: number, endMs: number, durationMs: number): string | null {
  if (!Number.isInteger(startMs) || !Number.isInteger(endMs)) return 'Times must be whole milliseconds.';
  if (startMs < 0 || endMs > durationMs) return 'The clip must stay inside the video.';
  const len = endMs - startMs;
  if (len < CLIP_MIN_MS || len > CLIP_MAX_MS) return 'A clip is 30 to 90 seconds long.';
  return null;
}

/** Marked moments as offsets into the recording. Moments outside the recording, or with no recording start, are dropped. */
export function momentOffsets(moments: readonly MomentInput[], recordingStartedAt: Date | null, durationMs: number): MomentMark[] {
  if (!recordingStartedAt) return [];
  const base = recordingStartedAt.getTime();
  const out: MomentMark[] = [];
  for (const m of moments) {
    const at = Date.parse(m.at);
    if (!Number.isFinite(at)) continue;
    const offset = at - base;
    if (offset < 0 || offset > durationMs) continue;
    const label = clean([m.kind, m.slideTitle, m.note].filter(Boolean).join(': '), 160);
    out.push({ offset_ms: offset, label });
  }
  return out.sort((a, b) => a.offset_ms - b.offset_ms);
}

export const confidenceOf = (marks: readonly MomentMark[]): ClipConfidence => (marks.length ? 'normal' : 'lower');

const stamp = (ms: number): string => {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

/** The transcript as "[mm:ss] text" lines, cut to a fixed budget so a long session cannot blow the prompt. */
export function transcriptForPrompt(segments: readonly Segment[], budget = TRANSCRIPT_PROMPT_CHARS): string {
  const lines: string[] = [];
  let used = 0;
  for (const s of segments) {
    const line = `[${Math.round(s.start_s)}s] ${s.text.trim()}`;
    if (used + line.length + 1 > budget) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join('\n');
}

export const CLIP_PROMPT_VERSION = 'brand-clips-v1';

export function clipPromptMessages(segments: readonly Segment[], marks: readonly MomentMark[], durationMs: number):
  Array<{ role: 'system' | 'user'; content: string }> {
  const marked = marks.length
    ? marks.map((m) => `- ${Math.round(m.offset_ms / 1000)}s ${m.label}`).join('\n')
    : '(none: pick from the transcript alone)';
  return [
    {
      role: 'system',
      content: 'You pick short clips from a recorded AI session for a business leader\'s LinkedIn. Each clip is 30 to 90 seconds, '
        + 'stands on its own, and names one business problem a leader would recognize. No client names. '
        + 'Answer only JSON: {"clips":[{"start_s":number,"end_s":number,"hook":"first line of the post","problem":"the business problem"}]}. '
        + `At most ${MAX_SUGGESTIONS} clips, best first, no overlaps.`,
    },
    {
      role: 'user',
      content: `Video length: ${Math.round(durationMs / 1000)} seconds.\nMarked moments:\n${marked}\n\nTranscript (seconds from start):\n${transcriptForPrompt(segments)}`,
    },
  ];
}

export interface CaptionLine { readonly start_ms: number; readonly end_ms: number; readonly text: string }
export interface ClipSpec {
  readonly version: 1;
  readonly source_start: string;
  readonly source_end: string;
  readonly start_ms: number;
  readonly end_ms: number;
  readonly duration_s: number;
  readonly hook: string;
  readonly problem: string;
  readonly captions: CaptionLine[];
  readonly script: string;
}

/** Captions are relative to the clip start and clipped to the clip; the script is the spoken text inside it. */
export function buildClipSpec(w: ClipWindow, segments: readonly Segment[]): ClipSpec {
  const captions: CaptionLine[] = [];
  for (const s of segments) {
    const a = Math.round(s.start_s * 1000);
    const b = Math.round(s.end_s * 1000);
    if (b <= w.start_ms || a >= w.end_ms || !s.text.trim()) continue;
    captions.push({ start_ms: Math.max(0, a - w.start_ms), end_ms: Math.min(w.end_ms, b) - w.start_ms, text: s.text.trim() });
  }
  return {
    version: 1,
    source_start: stamp(w.start_ms),
    source_end: stamp(w.end_ms),
    start_ms: w.start_ms,
    end_ms: w.end_ms,
    duration_s: (w.end_ms - w.start_ms) / 1000,
    hook: w.hook,
    problem: w.problem,
    captions,
    script: captions.map((c) => c.text).join(' '),
  };
}

const srtStamp = (ms: number): string => {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
};

/** The spec's captions as an SRT file for the cutter's subtitles filter. */
export function captionsSrt(spec: ClipSpec): string {
  return spec.captions.map((c, i) => `${i + 1}\n${srtStamp(c.start_ms)} --> ${srtStamp(c.end_ms)}\n${c.text}\n`).join('\n');
}

/** A clip's media is ready only once a cut MP4 exists; a spec alone leaves the slot in "needs_media". */
export const mediaStateOf = (produce: ProduceStatus | null): MediaState => (produce === 'cut' ? 'ready' : 'needs_media');

/** The cut must pass LinkedIn's video limits (the member connector), or it is a failed cut, never a ready one. */
export function cutRefusal(cut: { mime: string; byteSize: number; durationMs: number | null }): string | null {
  const caps = getProviderCapabilities('linkedin_member').video;
  if (!caps) return 'LinkedIn takes no video';
  if (cut.mime !== 'video/mp4') return 'Not an MP4';
  if (cut.byteSize <= 0) return 'Empty file';
  if (cut.byteSize > caps.maxSizeMb * 1024 * 1024) return `Over ${caps.maxSizeMb} MB`;
  if (cut.durationMs == null || cut.durationMs <= 0) return 'Duration unreadable';
  if (cut.durationMs > caps.maxDurationSec * 1000) return `Over ${caps.maxDurationSec} seconds`;
  return null;
}
