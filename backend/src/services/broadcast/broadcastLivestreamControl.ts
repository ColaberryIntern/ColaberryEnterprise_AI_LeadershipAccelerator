/**
 * Start and stop the Zoom-to-Cloudflare push for one occurrence, from inside the product.
 *
 * ## What this replaces
 *
 * Two classes have aired. Both were put on air by a person running a one-off script against
 * the Zoom API from a laptop, because the Zoom client's own livestream menu never completes
 * for this account. That meant the product could not air a class without an engineer awake,
 * and it meant the push outlived the broadcast: on 30 November the Cloudflare recording ran
 * 49 minutes past the producer's "end", because `end` was editorial only and nothing told
 * Zoom to stop pushing. The recording kept growing until the Zoom MEETING closed.
 *
 * This module is the fix for both. It is called from `broadcastCommandService` on exactly the
 * two committed transitions that should move the feed, so the producer's existing buttons do
 * the whole job:
 *
 *   mark_content_started  ->  configure the destination, then start the push
 *   end / cancel          ->  stop the push
 *
 * ## WHY `mark_content_started` AND NOT `go_live`
 *
 * `go_live` is editorial: it makes an occurrence watchable. `mark_content_started` is the
 * command that says the content itself has begun, and the state machine already requires it
 * BEFORE `go_live` (`broadcastStateMachine.ts`: `ContentNotStarted`). Starting the push there
 * gives Cloudflare the seconds it needs to accept the feed and begin a recording before anyone
 * is told to watch, and it anchors the recording to the content rather than to the moment an
 * audience was let in. Starting it at `go_live` would publish a player that shows nothing for
 * the first quarter minute.
 *
 * ## IT NEVER THROWS, AND THAT IS THE POINT
 *
 * Every function here returns a tagged result. A producer pressing "end" in front of an
 * audience must not get a 500 because Zoom rate-limited us, and a class must not be
 * unstoppable because the stop call failed. The caller logs the outcome and carries on - the
 * same contract `rollUpOccurrence` already has on this path, for the same reason.
 *
 * ## IDEMPOTENCY COMES FROM THE TRANSITION, NOT FROM A LEDGER HERE
 *
 * There is no "did I already start this" table, and there does not need to be one.
 * `broadcastCommandService` only calls this after an UPDATE guarded by
 * `WHERE version = :expected` actually changed a row, and `mark_content_started` is itself a
 * no-op once `content_started_at` is set. So a duplicate click, a retried request and two
 * concurrent producers all collapse to a single committed transition, and therefore to a single
 * start. Zoom's own configure call is idempotent, and a second `start` on a running push is
 * accepted without effect, so even a genuine double-fire is harmless.
 *
 * ## WHAT THIS CANNOT DO YET, STATED PLAINLY
 *
 * It controls the Zoom meeting recorded on the session row. Classes have so far streamed from
 * Ali's Personal Meeting Room, which lives on a DIFFERENT Zoom account from the one these
 * server-to-server credentials belong to - so for those meetings Zoom answers 404 and this
 * reports `MeetingNotFound` rather than pretending to have started a push. That is ticket
 * 10540856442 (which Zoom identity owns teaching), and it is a decision rather than a defect
 * in this module. Until it is settled, this works for classes that use the platform's own
 * minted meeting and refuses, loudly and in the logs, for the ones that do not.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { readLiveInput } from './providers/cloudflareStreamProvider';
import { sessionWorkspaceUrl } from './broadcastSessionLinks';
import {
  configureLivestream,
  setLivestreamStatus,
  ZoomLivestreamError,
  type LivestreamErrorClass,
} from '../zoom/zoomLivestream';

/**
 * The operator's off switch.
 *
 * Default ON, because a feature that is off is not the product. `off` or `false` disables every
 * side effect here while leaving the editorial state machine exactly as it is, which is the
 * state the last two airings ran in - so disabling this returns the system to known behavior
 * rather than to an untested one.
 */
export function zoomPushEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.BROADCAST_ZOOM_PUSH || '').trim().toLowerCase();
  return raw !== 'off' && raw !== 'false' && raw !== '0';
}

export type LivestreamRefusal =
  | 'disabled'
  | 'occurrence_not_found'
  | 'no_live_input'
  | 'no_session_link'
  | 'no_zoom_meeting'
  | 'cloudflare_unavailable'
  | 'zoom_failed';

export interface LivestreamOutcome {
  ok: boolean;
  /** True when Zoom was asked and agreed. False with no `reason` never happens. */
  started?: boolean;
  stopped?: boolean;
  /** Present on every refusal. Machine-readable, for the log and for a test. */
  reason?: LivestreamRefusal;
  /** The upstream class when the refusal came from Zoom or Cloudflare. */
  error_class?: LivestreamErrorClass | string;
  /** Set when the refusal is in fact the benign one: there was nothing left to stop. */
  alreadyStopped?: boolean;
  meetingId?: string;
}

export interface LivestreamControlOptions {
  correlationId?: string;
  env?: NodeJS.ProcessEnv;
  /** Test seams. Production supplies none of these. */
  readLiveInputImpl?: typeof readLiveInput;
  configureImpl?: typeof configureLivestream;
  setStatusImpl?: typeof setLivestreamStatus;
}

interface TargetRow {
  occurrence_id: string;
  provider_session_id: string | null;
  session_id: string | null;
  zoom_meeting_id: string | null;
}

function log(
  level: 'info' | 'warn' | 'error',
  event: string,
  outcome: 'success' | 'failure',
  context: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service: 'broadcast-livestream',
    event,
    outcome,
    ...extra,
    context,
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/**
 * Everything needed to drive one occurrence's push, in one query.
 *
 * The join goes through `broadcast_source_refs`, which is the only session-to-occurrence link
 * in this schema (`ensureStudioSetupSchema.ts` says so explicitly). A LEFT JOIN rather than an
 * inner one, because "the occurrence exists but has no session" and "no occurrence" need
 * different answers: the first is a backfilled or non-session airing, the second is a bug in
 * the caller.
 */
export async function loadLivestreamTarget(occurrenceId: string): Promise<TargetRow | null> {
  const rows = await sequelize.query<TargetRow>(
    `SELECT o.id AS occurrence_id,
            o.provider_session_id,
            r.source_id AS session_id,
            s.zoom_meeting_id
       FROM broadcast_occurrences o
       LEFT JOIN broadcast_source_refs r
         ON r.occurrence_id = o.id AND r.source_type = 'live_session'
       LEFT JOIN live_sessions s
         ON s.id::text = r.source_id
      WHERE o.id = :id
      LIMIT 1`,
    { replacements: { id: occurrenceId }, type: QueryTypes.SELECT },
  );
  return rows[0] ?? null;
}

/**
 * Configure the destination and start the push for an occurrence.
 *
 * Order matters and is not an accident: Cloudflare is read first, because its stream key is the
 * thing Zoom needs and a Cloudflare failure must not leave Zoom pointed at a half-written
 * destination. Then configure, then start.
 */
export async function startLivestreamForOccurrence(
  occurrenceId: string,
  opts: LivestreamControlOptions = {},
): Promise<LivestreamOutcome> {
  const correlationId = opts.correlationId ?? null;
  const base = { occurrence_id: occurrenceId, correlation_id: correlationId };

  if (!zoomPushEnabled(opts.env)) {
    log('info', 'livestream_start_skipped', 'success', base, { reason: 'disabled' });
    return { ok: false, reason: 'disabled' };
  }

  const target = await loadLivestreamTarget(occurrenceId);
  if (!target) {
    log('error', 'livestream_start_refused', 'failure', base, { reason: 'occurrence_not_found' });
    return { ok: false, reason: 'occurrence_not_found' };
  }
  if (!target.provider_session_id) {
    log('error', 'livestream_start_refused', 'failure', base, { reason: 'no_live_input' });
    return { ok: false, reason: 'no_live_input' };
  }
  if (!target.session_id) {
    log('error', 'livestream_start_refused', 'failure', base, { reason: 'no_session_link' });
    return { ok: false, reason: 'no_session_link' };
  }
  if (!target.zoom_meeting_id) {
    /**
     * The session has no Zoom meeting. Worth an error rather than a warning: the class has a
     * player, an audience and a recording destination, and no video will ever reach any of
     * them.
     */
    log('error', 'livestream_start_refused', 'failure',
      { ...base, session_id: target.session_id }, { reason: 'no_zoom_meeting' });
    return { ok: false, reason: 'no_zoom_meeting' };
  }

  const readInput = opts.readLiveInputImpl ?? readLiveInput;
  const configure = opts.configureImpl ?? configureLivestream;
  const setStatus = opts.setStatusImpl ?? setLivestreamStatus;
  const meetingId = target.zoom_meeting_id;

  let input;
  try {
    input = await readInput(target.provider_session_id, { correlationId: correlationId ?? undefined });
  } catch (err) {
    const error_class = (err as { error_class?: string })?.error_class ?? (err as Error)?.name ?? 'UpstreamUnavailable';
    log('error', 'livestream_start_refused', 'failure', base, {
      reason: 'cloudflare_unavailable',
      error_class,
    });
    return { ok: false, reason: 'cloudflare_unavailable', error_class };
  }

  try {
    await configure(
      meetingId,
      {
        streamUrl: input.rtmpsUrl,
        streamKey: input.rtmpsStreamKey,
        pageUrl: sessionWorkspaceUrl(target.session_id),
      },
      { correlationId: correlationId ?? undefined },
    );
    await setStatus(meetingId, 'start', { correlationId: correlationId ?? undefined });
  } catch (err) {
    const error_class = err instanceof ZoomLivestreamError
      ? err.error_class
      : ((err as Error)?.name ?? 'UpstreamUnavailable');
    log('error', 'livestream_start_refused', 'failure',
      { ...base, meeting_id: meetingId }, { reason: 'zoom_failed', error_class });
    return { ok: false, reason: 'zoom_failed', error_class, meetingId };
  }

  log('info', 'livestream_started', 'success', {
    ...base,
    meeting_id: meetingId,
    live_input_uid: target.provider_session_id,
    stream_key_present: true,
  });
  return { ok: true, started: true, meetingId };
}

/**
 * Stop the push.
 *
 * `MeetingNotStarted` is reported as a SUCCESS with `alreadyStopped`, because it is not a
 * failure of the stop: Zoom answers 400 code 3000 when the meeting is no longer running, which
 * means the push is already gone. Treating that as an error would make every normal "producer
 * ended after the meeting closed" look like a fault and bury the real ones.
 */
export async function stopLivestreamForOccurrence(
  occurrenceId: string,
  opts: LivestreamControlOptions = {},
): Promise<LivestreamOutcome> {
  const correlationId = opts.correlationId ?? null;
  const base = { occurrence_id: occurrenceId, correlation_id: correlationId };

  if (!zoomPushEnabled(opts.env)) {
    log('info', 'livestream_stop_skipped', 'success', base, { reason: 'disabled' });
    return { ok: false, reason: 'disabled' };
  }

  const target = await loadLivestreamTarget(occurrenceId);
  if (!target) {
    log('error', 'livestream_stop_refused', 'failure', base, { reason: 'occurrence_not_found' });
    return { ok: false, reason: 'occurrence_not_found' };
  }
  if (!target.zoom_meeting_id) {
    // Nothing this module ever started, so nothing it can stop. Warning, not error: an
    // occurrence with no Zoom meeting was never pushing in the first place.
    log('warn', 'livestream_stop_refused', 'failure', base, { reason: 'no_zoom_meeting' });
    return { ok: false, reason: 'no_zoom_meeting' };
  }

  const setStatus = opts.setStatusImpl ?? setLivestreamStatus;
  const meetingId = target.zoom_meeting_id;

  try {
    await setStatus(meetingId, 'stop', { correlationId: correlationId ?? undefined });
  } catch (err) {
    const error_class = err instanceof ZoomLivestreamError
      ? err.error_class
      : ((err as Error)?.name ?? 'UpstreamUnavailable');

    if (error_class === 'MeetingNotStarted') {
      log('info', 'livestream_stop_noop', 'success',
        { ...base, meeting_id: meetingId }, { error_class });
      return { ok: true, stopped: false, alreadyStopped: true, meetingId };
    }

    log('error', 'livestream_stop_refused', 'failure',
      { ...base, meeting_id: meetingId }, { reason: 'zoom_failed', error_class });
    return { ok: false, reason: 'zoom_failed', error_class, meetingId };
  }

  log('info', 'livestream_stopped', 'success', { ...base, meeting_id: meetingId });
  return { ok: true, stopped: true, meetingId };
}
