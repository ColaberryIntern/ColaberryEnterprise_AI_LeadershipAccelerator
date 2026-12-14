/**
 * Same-night handoff (WL9.4), the pure rules: which Zoom recording is the class, which file is the
 * video, when to wait, retry or give up, and what the Basecamp to-do and comment say. No I/O here,
 * so every rule is unit-tested.
 *
 * Why matching is by time window, not meeting id: every Weekly Live class uses Ali's one personal
 * room (8563379136), so the meeting id names every class at once. The recording that belongs to a
 * class is the one on that room whose run overlaps the class window most.
 */

/** Every Weekly Live class runs on Ali's one personal room; also used by brand transcripts (BE5.2). */
export const weeklyLiveRoomId = (): string => process.env.WEEKLY_LIVE_ZOOM_ROOM_ID || '8563379136';

export const MAX_ATTEMPTS = 3;
/** Zoom finishes the MP4 first and the transcript later. Wait this long for it, then post the video alone. */
export const TRANSCRIPT_WAIT_MS = 6 * 60 * 60 * 1000;
/** No recording this long after class: stop waiting and say so. */
export const GIVE_UP_MS = 48 * 60 * 60 * 1000;
/** Do not look before the class has ended plus this. */
export const SETTLE_MS = 15 * 60 * 1000;

export interface RecordingFile {
  id?: string; file_type: string; file_extension?: string; recording_type?: string;
  download_url: string; file_size?: number;
}
export interface RoomRecording {
  id?: number | string; uuid?: string; start_time?: string; duration?: number; share_url?: string;
  recording_files?: RecordingFile[];
}
export interface ChosenRecording {
  uuid: string; startTime: string; shareUrl: string | null; files: RecordingFile[]; overlapMinutes: number;
}

/** Minutes the recording [start, start + duration] overlaps the class window. */
function overlapMinutes(r: RoomRecording, windowStart: Date, windowEnd: Date): number {
  if (!r.start_time) return 0;
  const start = Date.parse(r.start_time);
  if (Number.isNaN(start)) return 0;
  const end = start + Math.max(0, r.duration ?? 0) * 60_000;
  return Math.max(0, (Math.min(end, windowEnd.getTime()) - Math.max(start, windowStart.getTime())) / 60_000);
}

/**
 * The recording on `roomId` that overlaps the class window most, if it overlaps at least 10 minutes.
 * A pre-class test start or a later meeting on the same room never wins against the class itself.
 */
export function chooseRecording(meetings: readonly RoomRecording[], roomId: string, windowStart: Date, windowEnd: Date): ChosenRecording | null {
  const want = String(roomId).replace(/\s/g, '');
  let best: ChosenRecording | null = null;
  for (const m of meetings) {
    if (String(m.id ?? '').replace(/\s/g, '') !== want || !m.uuid || !m.start_time) continue;
    const ov = overlapMinutes(m, windowStart, windowEnd);
    if (ov < 10 || (best && ov <= best.overlapMinutes)) continue;
    best = { uuid: m.uuid, startTime: m.start_time, shareUrl: m.share_url ?? null, files: m.recording_files ?? [], overlapMinutes: Math.round(ov) };
  }
  return best;
}

const VIEW_PREFERENCE = ['shared_screen_with_speaker_view', 'shared_screen_with_gallery_view', 'active_speaker', 'shared_screen'];

/** The class video: the screen-share-with-speaker MP4 when Zoom made one, else the largest MP4. */
export function chooseVideo(files: readonly RecordingFile[]): RecordingFile | null {
  const mp4 = files.filter((f) => String(f.file_type).toUpperCase() === 'MP4' && f.download_url);
  if (!mp4.length) return null;
  for (const view of VIEW_PREFERENCE) {
    const hit = mp4.find((f) => f.recording_type === view);
    if (hit) return hit;
  }
  return [...mp4].sort((a, b) => (b.file_size ?? 0) - (a.file_size ?? 0))[0];
}

export type Timing = 'too_early' | 'look' | 'give_up';

/** Before class ends plus 15 minutes: too early. Past 48 hours with nothing posted: give up. */
export function timing(now: Date, windowEnd: Date): Timing {
  const t = now.getTime() - windowEnd.getTime();
  if (t < SETTLE_MS) return 'too_early';
  if (t > GIVE_UP_MS) return 'give_up';
  return 'look';
}

/** Wait for the transcript, or post the video alone because the wait is over. */
export function waitForTranscript(now: Date, windowEnd: Date, hasTranscript: boolean): boolean {
  return !hasTranscript && now.getTime() - windowEnd.getTime() < TRANSCRIPT_WAIT_MS;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Dec 7, 2026" from "2026-12-07", with no timezone shift. */
export function shortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** The one to-do per class, matched by this exact title before anything is created. */
export function todoTitle(sessionDate: string): string {
  return `Weekly Live Ep ${shortDate(sessionDate)}: class video and transcript`;
}

/** Two days after class: the to-do's due date (every to-do here carries one). */
export function dueOn(sessionDate: string): string {
  const d = new Date(`${sessionDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 2);
  return d.toISOString().slice(0, 10);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mention = (sgid: string) => `<bc-attachment sgid="${esc(sgid)}" content-type="application/vnd.basecamp.mention"></bc-attachment>`;
const file = (sgid: string) => `<bc-attachment sgid="${esc(sgid)}"></bc-attachment>`;

export interface CommentParts {
  classTitle: string; sessionDate: string; mentionSgids: string[];
  videoSgid: string | null; shareUrl: string | null;
  vttSgid: string | null; textSgid: string | null; speakers: number;
}

/**
 * The single comment: who it is for, the video (attached, or the Zoom link when the upload could not
 * be made), and the transcript twice (VTT for captions, plain text to read). Plain words, no dashes.
 */
export function commentHtml(p: CommentParts): string {
  const lines: string[] = [];
  lines.push(`<div>${p.mentionSgids.map(mention).join(' ')} Class video and transcript from <strong>${esc(p.classTitle)}</strong> (${esc(shortDate(p.sessionDate))}), posted the same night.</div>`);
  if (p.videoSgid) lines.push(`<div><strong>Video:</strong></div>${file(p.videoSgid)}`);
  else if (p.shareUrl) lines.push(`<div><strong>Video:</strong> the file could not be attached this time, so here is the Zoom recording: <a href="${esc(p.shareUrl)}">${esc(p.shareUrl)}</a></div>`);
  else lines.push('<div><strong>Video:</strong> Zoom did not provide a video file for this class.</div>');
  if (p.vttSgid && p.textSgid) {
    lines.push(`<div><strong>Transcript</strong> from Zoom, ${p.speakers} speaker${p.speakers === 1 ? '' : 's'} named. The .vtt is for captions, the .txt is for reading.</div>${file(p.vttSgid)}${file(p.textSgid)}`);
  } else {
    lines.push('<div><strong>Transcript:</strong> Zoom had not produced one six hours after class, so this post has the video only.</div>');
  }
  lines.push('<div>The transcript has attendee names and voices: keep it inside this to-do, never public.</div>');
  return lines.join('');
}

/** A short, safe error line for the status table and the Studio page: class name and message, no URLs or tokens. */
export function errorLine(e: unknown): string {
  const name = e instanceof Error ? (e as Error & { error_class?: string }).error_class || e.name : 'Unknown';
  const msg = e instanceof Error ? e.message : String(e);
  return `${name}: ${msg.replace(/https?:\/\/\S+/g, '<url>').replace(/(access_token|token|Bearer)[=\s]+\S+/gi, '$1 <redacted>')}`.slice(0, 300);
}
