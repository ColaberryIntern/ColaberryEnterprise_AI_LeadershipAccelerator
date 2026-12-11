import { randomUUID } from 'crypto';
import { classInstant } from '../../centralDate';
import { getZoomAccessToken } from '../../zoom/zoomApiClient';
import { downloadTranscriptBody, listHostRecordings, parseVtt, pickTranscriptFile, renderTranscript } from '../../zoom/zoomTranscripts';
import * as bc from './handoffBasecamp';
import { contentDescription, contentDueOn, contentTodoTitle } from './contentTodo';
import {
  chooseRecording, chooseVideo, commentHtml, dueOn, errorLine, timing, todoTitle, waitForTranscript,
  type RecordingFile, type RoomRecording,
} from './handoffRules';
import * as store from './handoffStore';

/**
 * Same-night handoff (WL9.4): after a Weekly Live class, post ONE comment on the class's Basecamp
 * to-do with the Zoom video and the speaker-labeled Zoom transcript, tagging Piyush and Sohail.
 *
 * Runs at the end of the existing 30-minute SessionRecordingIngest sweep (no new scheduler), behind
 * WEEKLY_LIVE_HANDOFF_ENABLED (default off; off means nothing is read or posted).
 *
 * Failure modes handled:
 *  - no recording yet: waits (no attempt spent); after 48 hours, failed "no recording".
 *  - transcript not ready: waits up to 6 hours after class, then posts the video alone.
 *  - Zoom or Basecamp error BEFORE the comment: retried on the next sweep, at most 3 attempts, then failed.
 *  - error ON the comment POST: failed at once, never retried (the comment may exist; never post twice).
 *  - video upload fails (size, timeout): the comment carries the Zoom link instead; status says "link".
 *  - a run dying mid-post: failed after 45 minutes by failStaleClaims, never retried.
 * Not handled: a recording made from another host's room (not in this host's listing) stays "no recording".
 */
export const enabled = () => process.env.WEEKLY_LIVE_HANDOFF_ENABLED === 'true';
const ROOM = () => process.env.WEEKLY_LIVE_ZOOM_ROOM_ID || '8563379136';

export interface HandoffDeps {
  now: Date;
  isEnabled: () => boolean;
  listRecordings: (from: string, to: string) => Promise<RoomRecording[]>;
  downloadTranscript: (f: RecordingFile) => Promise<string>;
  openVideo: (f: RecordingFile) => Promise<ReadableStream<Uint8Array>>;
  bc: typeof bc;
  store: typeof store;
}

async function openZoomVideo(f: RecordingFile): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(f.download_url, { headers: { Authorization: `Bearer ${await getZoomAccessToken()}` }, signal: AbortSignal.timeout(15 * 60 * 1000) });
  if (!res.ok || !res.body) throw Object.assign(new Error(`Zoom video download error ${res.status}`), { error_class: 'UpstreamUnavailable' });
  return res.body as ReadableStream<Uint8Array>;
}

const DEFAULT_DEPS: Omit<HandoffDeps, 'now'> = {
  isEnabled: enabled,
  listRecordings: (from, to) => listHostRecordings(from, to) as Promise<RoomRecording[]>,
  downloadTranscript: (f) => downloadTranscriptBody(f),
  openVideo: openZoomVideo,
  bc,
  store,
};

export interface RunOptions {
  /** Print what would happen; write nothing anywhere. */
  dry?: boolean;
  /** Only this class. */
  sessionId?: string;
  /** Post to this to-do instead (bucket + to-do id), with nobody tagged, and record nothing: the production check. */
  sandbox?: { bucket: number; todoId: number };
}

export type Outcome =
  | { session: string; outcome: 'too_early' | 'no_recording' | 'waiting_for_transcript' | 'not_claimed' }
  | { session: string; outcome: 'would_post'; title: string; recording: string; video: string | null; transcript: boolean; todo: string }
  | { session: string; outcome: 'sent'; todoId: number; commentId: number; video: 'attached' | 'link' }
  | { session: string; outcome: 'gave_up' | 'retry' | 'failed'; error: string };

const centralToday = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const log = (level: 'info' | 'warn' | 'error', event: string, extra: Record<string, unknown>) =>
  (level === 'error' ? console.error : console.log)(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event: `weekly_live.handoff.${event}`, ...extra }));

export async function runHandoff(opts: RunOptions = {}, partial: Partial<HandoffDeps> = {}): Promise<{ ran: boolean; outcomes: Outcome[] }> {
  const d: HandoffDeps = { now: new Date(), ...DEFAULT_DEPS, ...partial };
  const correlation_id = randomUUID();
  const started = Date.now();
  const writes = !opts.dry && !opts.sandbox;
  if (!opts.dry && !opts.sandbox && !d.isEnabled()) return { ran: false, outcomes: [] };

  if (writes) {
    const stale = await d.store.failStaleClaims();
    if (stale) log('warn', 'stale_claims_failed', { correlation_id, outcome: 'partial', context: { count: stale } });
  }
  const all = await d.store.candidates(centralToday(d.now));
  const list = opts.sessionId ? all.filter((c) => c.id === opts.sessionId) : all;
  const byDate = new Map<string, RoomRecording[]>();
  const outcomes: Outcome[] = [];

  for (const s of list) {
    const windowStart = classInstant(s.session_date, s.start_time);
    const windowEnd = classInstant(s.session_date, s.end_time || s.start_time);
    if (s.end_time == null) windowEnd.setTime(windowStart.getTime() + 60 * 60 * 1000);
    const when = timing(d.now, windowEnd);
    if (when === 'too_early') { outcomes.push({ session: s.id, outcome: 'too_early' }); continue; }
    if (writes) await d.store.ensureRow(s.id);

    let meetings = byDate.get(s.session_date);
    if (!meetings) { meetings = await d.listRecordings(addDays(s.session_date, -1), addDays(s.session_date, 1)); byDate.set(s.session_date, meetings); }
    const rec = chooseRecording(meetings, ROOM(), windowStart, windowEnd);
    if (!rec) {
      if (when === 'give_up') {
        if (writes) await d.store.markFailed(s.id, 'No Zoom recording of this class was found within 48 hours.');
        outcomes.push({ session: s.id, outcome: 'gave_up', error: 'no recording' });
      } else {
        if (writes) await d.store.noteWaiting(s.id, 'Waiting for the Zoom recording.');
        outcomes.push({ session: s.id, outcome: 'no_recording' });
      }
      continue;
    }
    const transcript = pickTranscriptFile(rec.files);
    if (waitForTranscript(d.now, windowEnd, Boolean(transcript))) {
      if (writes) await d.store.noteWaiting(s.id, 'Waiting for the Zoom transcript.');
      outcomes.push({ session: s.id, outcome: 'waiting_for_transcript' });
      continue;
    }
    const video = chooseVideo(rec.files);
    const title = todoTitle(s.session_date);
    if (opts.dry) {
      outcomes.push({ session: s.id, outcome: 'would_post', title, recording: rec.startTime, video: video ? `${Math.round((video.file_size ?? 0) / 1e6)} MB ${video.recording_type ?? 'mp4'}` : null, transcript: Boolean(transcript), todo: opts.sandbox ? `sandbox ${opts.sandbox.todoId}` : title });
      continue;
    }
    if (writes && !(await d.store.claim(s.id, rec.uuid))) { outcomes.push({ session: s.id, outcome: 'not_claimed' }); continue; }

    let stage: 'prepare' | 'comment' = 'prepare';
    try {
      const target = opts.sandbox ? { ...d.bc.liveTarget(), bucket: opts.sandbox.bucket, assignee: null, mentions: [] } : d.bc.liveTarget();
      const existing = writes ? await d.store.getHandoff(s.id) : null;
      let todoId = opts.sandbox?.todoId ?? (existing?.todo_id ? Number(existing.todo_id) : 0);
      if (!todoId) { todoId = (await d.bc.findOrCreateTodo(target, title, dueOn(s.session_date))).id; if (writes) await d.store.setTodo(s.id, todoId); }
      const mentionSgids = await Promise.all(target.mentions.concat(target.assignee ? [target.assignee] : []).map((id) => d.bc.personSgid(id)));

      let vttSgid: string | null = null; let textSgid: string | null = null; let speakers = 0;
      if (transcript) {
        const vtt = await d.downloadTranscript(transcript.file);
        const cues = parseVtt(vtt);
        speakers = new Set(cues.map((c) => c.speaker).filter(Boolean)).size;
        const base = `weekly-live-${s.session_date}-transcript`;
        vttSgid = await d.bc.uploadText(`${base}.vtt`, vtt, 'text/vtt');
        textSgid = await d.bc.uploadText(`${base}.txt`, renderTranscript(cues), 'text/plain');
      }
      let videoSgid: string | null = null;
      if (video?.file_size) {
        try {
          videoSgid = await d.bc.uploadStream(`weekly-live-${s.session_date}-class.mp4`, video.file_size, 'video/mp4', () => d.openVideo(video));
        } catch (e) {
          log('warn', 'video_upload_failed', { correlation_id, outcome: 'partial', error_class: errorLine(e).split(':')[0], context: { session_id: s.id, size_mb: Math.round(video.file_size / 1e6) } });
        }
      }
      stage = 'comment';
      const commentId = await d.bc.postComment(target, todoId, commentHtml({ classTitle: s.title, sessionDate: s.session_date, mentionSgids, videoSgid, shareUrl: rec.shareUrl, vttSgid, textSgid, speakers }));
      const mode = videoSgid ? 'attached' : 'link';
      if (writes) await d.store.markSent(s.id, commentId, mode);
      outcomes.push({ session: s.id, outcome: 'sent', todoId, commentId, video: mode });
      log('info', 'sent', { correlation_id, outcome: 'success', duration_ms: Date.now() - started, context: { session_id: s.id, todo_id: todoId, video: mode, speakers, sandbox: Boolean(opts.sandbox) } });

      /**
       * The content work order (WL9.6), created only AFTER the video post is recorded as sent.
       *
       * Deliberately in its own try and never rethrown. The video reaching Piyush is this job's
       * promise; a Basecamp failure on a second to-do must not mark a delivered handoff as failed,
       * because `markFailed` on the comment stage is what stops the next sweep posting the video
       * twice. A miss here is logged and can be made by hand, which is what happened every week
       * before this existed.
       */
      if (!opts.sandbox) {
        try {
          const made = await d.bc.findOrCreateTodoWith(target, {
            title: contentTodoTitle(s.session_date),
            due: contentDueOn(s.session_date),
            description: contentDescription({ classTitle: s.title, sessionDate: s.session_date, videoTodoTitle: title }),
            assigneeIds: d.bc.contentAssignees(target),
          });
          log('info', 'content_todo', { correlation_id, outcome: 'success', context: { session_id: s.id, todo_id: made.id, created: made.created } });
        } catch (e) {
          log('error', 'content_todo_failed', { correlation_id, outcome: 'failure', error_class: errorLine(e).split(':')[0], context: { session_id: s.id } });
        }
      }
    } catch (e) {
      const error = errorLine(e);
      if (stage === 'comment') {
        if (writes) await d.store.markFailed(s.id, `The comment could not be confirmed (${error}). Check the to-do before posting by hand.`);
        outcomes.push({ session: s.id, outcome: 'failed', error });
      } else {
        if (writes) await d.store.markRetry(s.id, error);
        outcomes.push({ session: s.id, outcome: 'retry', error });
      }
      log('error', 'attempt_failed', { correlation_id, outcome: 'failure', error_class: error.split(':')[0], context: { session_id: s.id, stage } });
    }
  }
  log('info', 'run', { correlation_id, outcome: 'success', duration_ms: Date.now() - started, context: { checked: list.length, dry: Boolean(opts.dry), sandbox: Boolean(opts.sandbox), outcomes: outcomes.map((o) => o.outcome) } });
  return { ran: true, outcomes };
}
