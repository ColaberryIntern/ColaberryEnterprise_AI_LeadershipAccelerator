import type { Moment, MomentKind } from '../moments/moments';

/**
 * Clip offsets (WL6.2): turn the live's "mark a moment" wall-clock taps into offsets into the class
 * recording, so Piyush opens the video at the right second instead of reading a 40,000 character
 * transcript looking for the bit Ali meant.
 *
 * Pure on purpose. The recording's start comes from Zoom (ChosenRecording.startTime in handoffRules),
 * because weekly_live_handoffs stores the recording's uuid and not when it began, so the caller passes
 * it in. That also makes every case below testable without Zoom, a database or a clock.
 *
 * Lead-in: a moment is tapped after the good line lands, never before it, so a clip starting at the tap
 * starts late and loses the setup. Every mark is pulled back LEAD_IN_SECONDS and clamped at 0.
 *
 * Failure modes handled: a tap before the recording rolled is dropped with a reason rather than clamped
 * to zero, because a clip at 0:00 where nothing happens wastes the editor's time; a tap past the end of
 * a known duration is dropped the same way; an unreadable timestamp is dropped, never guessed. Marks
 * come back oldest first, the order an editor works in, whatever order they arrived in.
 *
 * Not handled: a class recorded as two Zoom files because recording stopped and restarted. The caller
 * picks one recording, so taps inside the gap fall outside it and are dropped with a reason. Nothing
 * here silently stretches one recording's clock over the gap.
 */

/** Seconds of setup kept before each tap. Editors can trim forward; they cannot invent footage. */
export const LEAD_IN_SECONDS = 20;

export interface ClipMark {
  momentId: string;
  kind: MomentKind;
  /** Where the clip should start: the tap pulled back by the lead-in, never below 0. */
  startSeconds: number;
  /** Where the tap itself landed. */
  tapSeconds: number;
  /** startSeconds as M:SS, or H:MM:SS once the class passes an hour. */
  timecode: string;
  /** tapSeconds in the same format. */
  tapTimecode: string;
  slideIndex: number | null;
  slideTitle: string | null;
  note: string | null;
}

export interface DroppedMark {
  momentId: string;
  reason: string;
}

export interface ClipOffsets {
  clips: ClipMark[];
  dropped: DroppedMark[];
}

export interface ClipOptions {
  /** The recording's length. Omit when Zoom did not report one: nothing is then dropped for being late. */
  durationMinutes?: number | null;
  leadInSeconds?: number;
}

export class ClipOffsetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/** Seconds as M:SS, or H:MM:SS past an hour. Rejects negatives: a caller with one has a bug, not a clip. */
export function timecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) throw new ClipOffsetError(`a timecode needs a whole number of seconds, got ${seconds}`);
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function clipOffsets(recordingStart: string, moments: readonly Moment[], opts: ClipOptions = {}): ClipOffsets {
  const start = Date.parse(recordingStart);
  if (!Number.isFinite(start)) throw new ClipOffsetError(`the recording start time could not be read: ${recordingStart}`);

  const leadIn = opts.leadInSeconds ?? LEAD_IN_SECONDS;
  if (!Number.isFinite(leadIn) || leadIn < 0) throw new ClipOffsetError(`the lead-in must be zero or more seconds, got ${leadIn}`);

  const duration = opts.durationMinutes;
  const endSeconds = typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration * 60 : null;

  const clips: ClipMark[] = [];
  const dropped: DroppedMark[] = [];

  for (const m of moments) {
    const at = Date.parse(m.at);
    if (!Number.isFinite(at)) {
      dropped.push({ momentId: m.id, reason: 'its timestamp could not be read' });
      continue;
    }
    const tapSeconds = Math.round((at - start) / 1000);
    if (tapSeconds < 0) {
      dropped.push({ momentId: m.id, reason: `tapped ${Math.abs(tapSeconds)}s before the recording started` });
      continue;
    }
    if (endSeconds !== null && tapSeconds > endSeconds) {
      dropped.push({ momentId: m.id, reason: `tapped ${tapSeconds - Math.round(endSeconds)}s after the recording ended` });
      continue;
    }
    const startSeconds = Math.max(0, tapSeconds - leadIn);
    clips.push({
      momentId: m.id,
      kind: m.kind,
      startSeconds,
      tapSeconds,
      timecode: timecode(startSeconds),
      tapTimecode: timecode(tapSeconds),
      slideIndex: m.slideIndex,
      slideTitle: m.slideTitle,
      note: m.note,
    });
  }

  // Oldest first: listMoments returns newest first, and an editor works forward through the recording.
  clips.sort((a, b) => a.tapSeconds - b.tapSeconds || a.momentId.localeCompare(b.momentId));
  return { clips, dropped };
}
