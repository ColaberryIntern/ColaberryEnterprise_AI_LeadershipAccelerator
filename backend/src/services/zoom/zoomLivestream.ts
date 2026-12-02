/**
 * Zoom's custom-livestream boundary: point a meeting at an RTMPS destination, then start or
 * stop the push.
 *
 * ## Why this exists
 *
 * Until now the backend had no livestream capability at all - the string `livestream` appeared
 * nowhere under `backend/src`. Every airing of Colaberry Live was started by a person running a
 * throwaway script from a terminal, because the Zoom desktop client's own
 * "Live on Custom Service" menu hangs indefinitely for this account. The API is therefore not a
 * convenience, it is the only path that works, and it belonged in the product rather than in a
 * scratchpad.
 *
 * ## The two calls, and why they are separate
 *
 * Zoom splits configuration from control, and so does this module:
 *
 *   PATCH /meetings/{id}/livestream         writes the destination (url, key, page)
 *   PATCH /meetings/{id}/livestream/status  starts or stops the push
 *
 * Configuration is durable and idempotent - writing the same destination twice is a no-op at
 * Zoom's end - while status is a transition against a meeting that must already be running.
 * Collapsing them into one function would hide that difference and make a retry of "start" also
 * rewrite the destination.
 *
 * ## THE STREAM KEY IS A SECRET AND NEVER LEAVES THIS MODULE IN TEXT
 *
 * The RTMPS stream key is as good as a broadcast credential: anyone holding it can push video
 * into our live input, which viewers would watch believing it came from us. So:
 *
 *   - no log line carries it, not even truncated or fingerprinted
 *   - `scrubSecret` removes it from any upstream error body before that body is attached to an
 *     Error, because an echoed request body in a 400 response would otherwise travel into logs
 *   - callers get `stream_key_present: true | false`, which is the only fact they need
 *
 * ## Failure classification is pure, and separate from the call
 *
 * `classifyLivestreamFailure` is a pure function over (http status, zoom error code). That is
 * what makes "a 400 with code 3000 means the meeting has not started yet, and retrying will
 * never help" a tested fact rather than a comment. Zoom returns 200-family statuses for several
 * genuinely different conditions, and the retry decision depends entirely on telling them apart.
 */
import { env } from '../../config/env';
import { getZoomAccessToken, zoomFetchWithTimeout, ZOOM_API_BASE } from './zoomApiClient';

/** Zoom meeting ids are numeric. Anything else is a room name or a URL, not a typo. */
const MEETING_ID_PATTERN = /^\d{9,12}$/;

/** Small control calls. Deliberately tighter than a file transfer. */
export const LIVESTREAM_TIMEOUT_MS = 15_000;

/** Capped, as CLAUDE.md's Failure-First rules require. Three attempts, not "until it works". */
export const LIVESTREAM_MAX_ATTEMPTS = 3;
const BACKOFF_MS = [500, 1_500];

/**
 * Zoom's own granular and classic scope names for writing a meeting's livestream. Either form
 * satisfies it, the same way zoomScopePreflight treats the recording scopes.
 */
export const LIVESTREAM_WRITE_SCOPES = [
  'meeting:update:livestream:admin',
  'meeting:write:admin',
] as const;

export type LivestreamAction = 'start' | 'stop';

export type LivestreamErrorClass =
  | 'ValidationError'
  | 'AuthError'
  | 'ScopeMissing'
  | 'MeetingNotFound'
  | 'MeetingNotStarted'
  | 'RateLimitError'
  | 'UpstreamUnavailable'
  | 'TimeoutError'
  | 'ContractViolation'
  | 'NotConfigured';

export class ZoomLivestreamError extends Error {
  readonly error_class: LivestreamErrorClass;
  readonly status: number | null;
  readonly zoomCode: number | null;
  readonly retryable: boolean;

  constructor(
    error_class: LivestreamErrorClass,
    message: string,
    opts: { status?: number | null; zoomCode?: number | null; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = 'ZoomLivestreamError';
    this.error_class = error_class;
    this.status = opts.status ?? null;
    this.zoomCode = opts.zoomCode ?? null;
    this.retryable = opts.retryable ?? false;
  }
}

export interface LivestreamDestination {
  /** The RTMPS base, e.g. Cloudflare's `rtmps://live.cloudflare.com:443/live/`. */
  streamUrl: string;
  /** SECRET. Never logged, never echoed. */
  streamKey: string;
  /** Where Zoom tells attendees the stream can be watched. */
  pageUrl: string;
}

export interface LivestreamCallOptions {
  correlationId?: string;
  /** Test seam. Production leaves this alone and gets `zoomFetchWithTimeout`. */
  fetchImpl?: typeof zoomFetchWithTimeout;
  /** Test seam, so a retry path does not actually sleep. */
  sleepImpl?: (ms: number) => Promise<void>;
  timeoutMs?: number;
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
 * Remove a secret from text that is about to become an Error message or a log line.
 *
 * Pure and exported because it is a security guarantee, and a security guarantee that is not
 * tested is a hope. An empty or very short secret is ignored rather than replaced: scrubbing a
 * one-character string would redact most of the message and tell us nothing.
 */
export function scrubSecret(text: string, secret: string): string {
  if (!secret || secret.length < 8) return text;
  return text.split(secret).join('<redacted>');
}

export interface FailureVerdict {
  error_class: LivestreamErrorClass;
  retryable: boolean;
}

/**
 * What an upstream status means, and whether trying again could ever help.
 *
 * `zoomCode` is Zoom's own `code` field from the error body (null when the body had none). Two
 * of these mappings were learned the hard way during live tests:
 *
 *   code 3000 on a 400 is "Meeting has not started" - the exact response you get when you try
 *   to stop a push after the Zoom meeting has already closed. It is not a failure of the stop,
 *   it means there is nothing left to stop, and retrying is pointless.
 *
 *   code 4711 on a 403 is a missing scope, not a bad token. Retrying cannot fix it; only Ali
 *   changing the app's scopes can, so it must be reported differently from AuthError.
 */
export function classifyLivestreamFailure(status: number, zoomCode: number | null): FailureVerdict {
  if (status === 408) return { error_class: 'TimeoutError', retryable: true };
  if (status === 429) return { error_class: 'RateLimitError', retryable: true };
  if (status === 401) return { error_class: 'AuthError', retryable: false };
  if (status === 403) {
    return zoomCode === 4711
      ? { error_class: 'ScopeMissing', retryable: false }
      : { error_class: 'AuthError', retryable: false };
  }
  if (status === 404) return { error_class: 'MeetingNotFound', retryable: false };
  if (status === 400) {
    return zoomCode === 3000
      ? { error_class: 'MeetingNotStarted', retryable: false }
      : { error_class: 'ValidationError', retryable: false };
  }
  if (status >= 500) return { error_class: 'UpstreamUnavailable', retryable: true };
  return { error_class: 'ContractViolation', retryable: false };
}

/** Zoom's `code` out of an error body, or null when the body is not the documented shape. */
function zoomCodeFrom(body: string): number | null {
  try {
    const parsed = JSON.parse(body);
    return typeof parsed?.code === 'number' ? parsed.code : null;
  } catch {
    return null;
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function assertMeetingId(meetingId: string): void {
  if (!MEETING_ID_PATTERN.test(meetingId)) {
    throw new ZoomLivestreamError('ValidationError', 'meeting_id_must_be_numeric');
  }
}

/**
 * One authenticated PATCH, with a capped retry on the classes where a retry can help.
 *
 * `secret` is scrubbed from every error body before it is attached to anything. The request body
 * itself is never logged, for the same reason.
 */
async function patchWithRetry(
  path: string,
  body: unknown,
  secret: string,
  opts: LivestreamCallOptions,
  logContext: Record<string, unknown>,
): Promise<void> {
  const doFetch = opts.fetchImpl ?? zoomFetchWithTimeout;
  const sleep = opts.sleepImpl ?? defaultSleep;
  const timeoutMs = opts.timeoutMs ?? LIVESTREAM_TIMEOUT_MS;

  let lastError: ZoomLivestreamError | null = null;

  for (let attempt = 1; attempt <= LIVESTREAM_MAX_ATTEMPTS; attempt += 1) {
    const startedAt = Date.now();
    try {
      const token = await getZoomAccessToken();
      const res = await doFetch(
        `${ZOOM_API_BASE}${path}`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        timeoutMs,
      );

      if (res.ok || res.status === 204) {
        log('info', 'zoom_livestream_patch', 'success', logContext, {
          duration_ms: Date.now() - startedAt,
          attempt,
          status: res.status,
        });
        return;
      }

      const raw = await res.text();
      const detail = scrubSecret(raw, secret).slice(0, 200);
      const verdict = classifyLivestreamFailure(res.status, zoomCodeFrom(raw));
      lastError = new ZoomLivestreamError(verdict.error_class, detail || `zoom_status_${res.status}`, {
        status: res.status,
        zoomCode: zoomCodeFrom(raw),
        retryable: verdict.retryable,
      });
      log('warn', 'zoom_livestream_patch', 'failure', logContext, {
        duration_ms: Date.now() - startedAt,
        attempt,
        status: res.status,
        error_class: verdict.error_class,
        retryable: verdict.retryable,
      });
      if (!verdict.retryable) throw lastError;
    } catch (err) {
      if (err instanceof ZoomLivestreamError) {
        if (!err.retryable) throw err;
        lastError = err;
      } else {
        // An AbortError from the timeout, a DNS failure, or a thrown token fetch. All three are
        // worth one more try, and none of them should surface a raw upstream message.
        const aborted = (err as Error)?.name === 'AbortError';
        lastError = new ZoomLivestreamError(
          aborted ? 'TimeoutError' : 'UpstreamUnavailable',
          aborted ? 'zoom_request_timed_out' : 'zoom_request_failed',
          { retryable: true },
        );
        log('warn', 'zoom_livestream_patch', 'failure', logContext, {
          duration_ms: Date.now() - startedAt,
          attempt,
          error_class: lastError.error_class,
          retryable: true,
        });
      }
    }

    if (attempt < LIVESTREAM_MAX_ATTEMPTS) {
      await sleep(BACKOFF_MS[attempt - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]);
    }
  }

  throw lastError ?? new ZoomLivestreamError('UpstreamUnavailable', 'zoom_request_failed');
}

/** Throws unless the Zoom server-to-server credentials are present. */
export function assertLivestreamConfigured(): void {
  if (!env.zoomAccountId || !env.zoomClientId || !env.zoomClientSecret) {
    throw new ZoomLivestreamError('NotConfigured', 'zoom_not_configured');
  }
}

/**
 * Point a meeting at an RTMPS destination.
 *
 * Idempotent at Zoom's end: writing the same destination again changes nothing, which is why
 * the start path can safely configure every time rather than tracking whether it already did.
 */
export async function configureLivestream(
  meetingId: string,
  dest: LivestreamDestination,
  opts: LivestreamCallOptions = {},
): Promise<void> {
  assertLivestreamConfigured();
  assertMeetingId(meetingId);
  if (!dest.streamUrl || !dest.streamKey) {
    throw new ZoomLivestreamError('ValidationError', 'destination_incomplete');
  }

  await patchWithRetry(
    `/meetings/${meetingId}/livestream`,
    { stream_url: dest.streamUrl, stream_key: dest.streamKey, page_url: dest.pageUrl },
    dest.streamKey,
    opts,
    {
      meeting_id: meetingId,
      phase: 'configure',
      stream_url: dest.streamUrl,
      stream_key_present: true,
      correlation_id: opts.correlationId ?? null,
    },
  );
}

/**
 * Start or stop the push.
 *
 * The meeting must already be running: Zoom answers 400 code 3000 otherwise, which classifies
 * as `MeetingNotStarted`. On `stop` that is the normal answer when the meeting has already
 * ended, and the caller treats it as "nothing to stop" rather than as a fault.
 */
export async function setLivestreamStatus(
  meetingId: string,
  action: LivestreamAction,
  opts: LivestreamCallOptions = {},
): Promise<void> {
  assertLivestreamConfigured();
  assertMeetingId(meetingId);

  await patchWithRetry(
    `/meetings/${meetingId}/livestream/status`,
    { action },
    '',
    opts,
    {
      meeting_id: meetingId,
      phase: action,
      correlation_id: opts.correlationId ?? null,
    },
  );
}
