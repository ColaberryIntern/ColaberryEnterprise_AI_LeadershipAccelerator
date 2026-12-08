/**
 * The single HTTP door to GoHighLevel API v2.
 *
 * WHY V2. API v1 (`https://rest.gohighlevel.com/v1`) was retired. Its own error body named
 * `"sunsetAt":"2026-12-31T00:00:00.000Z"`, and from 2026-12-06 11:45 AM Central the host
 * stopped serving entirely: 145 consecutive sync failures, 0 successes in 28 hours. Probed
 * from the production box on 2026-12-07 with NO auth header at all, v1 answered HTTP 503
 * `no healthy upstream` while v2 answered a clean 401 from the same machine. The 401 was the
 * control: curl and egress were fine, so the 503 was GHL's, not ours.
 *
 * WHAT THIS FIXES BESIDES THE HOST. The v1 client called `response.json()` unconditionally, so
 * the gateway's plain-text `no healthy upstream` body surfaced in our logs as a JSON parse
 * error. An operator reading those logs saw a malformed-response bug in our code rather than
 * an upstream outage, which is how a hard failure stayed unexplained for most of a day. This
 * module reads the body as TEXT first and only then tries to parse it, so a non-JSON body is
 * reported as what it is: a status and the text the upstream actually sent.
 *
 * WHAT THIS MODULE DOES NOT DO. It does not know about contacts, leads, brands or routing. It
 * takes a path, a method, a credential and an optional body. Every endpoint-shaped decision
 * lives in `ghlContactsApi.ts`, and every destination-shaped decision in the routing layer.
 * That separation is what keeps this file the only place a host or a version header appears.
 *
 * The token is never logged, never included in an error message, and never returned.
 */
import { classifyError } from '../../utils/errorClassifier';
import type { GhlCredential } from './ghlCredentials';

/** The v2 host. The ONLY place this string belongs in backend source. */
export const GHL_V2_BASE = 'https://services.leadconnectorhq.com';

/**
 * The API version header v2 requires on every request, and why it is a setting.
 *
 * GHL's own documentation contradicts itself here. The Private Integration Token page's
 * examples send `Version: 2021-07-28`; every per-endpoint reference page says the required
 * value is `v3`. Nothing official says which is canonical.
 *
 * Probed against the live host from production on 2026-12-07 with NO credential:
 *   Version: v3            -> 401 "No Authorization header found for authentication!"
 *   Version: 2021-07-28    -> 401 "No Authorization header found for authentication!"
 *   Version: bogus-version -> 400 "Invalid API version segment 'bogus-version' at position 0"
 *   (header omitted)       -> 401 "version header was not found."
 *
 * The bogus value is the CONTROL: it proves the header is validated BEFORE auth, so an
 * unacceptable version surfaces as 400 rather than being ignored. Both real candidates were
 * therefore accepted, and the header is genuinely required.
 *
 * The default is `v3` because the per-endpoint reference pages are where the request and
 * response SHAPES in `ghlContactsApi.ts` were taken from, and shapes and version should come
 * from one source. What the probe could NOT establish without a token is whether the two
 * versions return the same shapes, so this is overridable by the `ghl_v2_version` setting:
 * if a smoke test shows a shape mismatch, an operator can change it without a redeploy.
 */
export const GHL_V2_DEFAULT_VERSION = 'v3';
export const GHL_V2_VERSION_SETTING = 'ghl_v2_version';

/** Only a shape GHL accepts as a version segment, so a typo cannot blank the header. */
const VERSION_VALUE = /^[A-Za-z0-9._-]{2,32}$/;

async function resolveVersion(): Promise<string> {
  try {
    const { getSetting } = await import('../settingsService');
    const raw = await getSetting(GHL_V2_VERSION_SETTING);
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value && VERSION_VALUE.test(value)) return value;
  } catch {
    // Settings unavailable is not a reason to send no version header: that is a guaranteed
    // 401. Fall through to the default, which is a value the live host accepts.
  }
  return GHL_V2_DEFAULT_VERSION;
}

const REQUEST_TIMEOUT_MS = 15_000;

export interface GhlV2Result<T = any> {
  success: boolean;
  data?: T;
  /** Operator-readable. Never contains the token. */
  error?: string;
  /** The HTTP status, when we got far enough to have one. Absent on a transport failure. */
  status?: number;
}

/**
 * Read a response body without assuming it is JSON.
 *
 * Returns the parsed value when the body parses, and the raw text otherwise. A gateway error,
 * an HTML error page and an empty body are all legitimate things to receive from an upstream
 * under load, and none of them should present as a parse bug in our own code.
 */
async function readBody(response: Response): Promise<{ parsed: any; text: string }> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    return { parsed: null, text: '' };
  }
  if (!text) return { parsed: null, text: '' };
  try {
    return { parsed: JSON.parse(text), text };
  } catch {
    return { parsed: null, text };
  }
}

/** The best operator-readable message available, preferring the upstream's own wording. */
function messageFrom(status: number, parsed: any, text: string): string {
  const fromJson = parsed?.message ?? parsed?.error ?? parsed?.msg;
  if (typeof fromJson === 'string' && fromJson.trim()) return `${status}: ${fromJson.trim()}`;
  if (Array.isArray(fromJson) && fromJson.length) return `${status}: ${fromJson.join('; ')}`;
  if (parsed) return `${status}: ${JSON.stringify(parsed).slice(0, 300)}`;
  if (text.trim()) return `${status}: ${text.trim().slice(0, 300)}`;
  return `${status}: no response body`;
}

/**
 * Lazy import, matching `alertDeliveryService.ts`'s convention: keeps the full Sequelize and
 * model graph out of every module that only wants to talk to GHL.
 */
async function emitFailureEvent(
  params: Parameters<typeof import('../aiEventService').emitAiEvent>[0]
): Promise<void> {
  try {
    const { emitAiEvent } = await import('../aiEventService');
    await emitAiEvent(params);
  } catch (err: any) {
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'emit_failure_event_failed',
      outcome: 'failure', error_class: err?.constructor?.name ?? 'Error',
      context: { event_type: params.event_type, message: err?.message },
    }));
  }
}

/**
 * One v2 request.
 *
 * `path` is everything after the host, including any query string, and the caller owns it.
 * v2 is not consistent about parameter casing across its own surfaces, so the endpoint
 * modules spell each one out rather than having this function build them.
 */
export async function ghlV2Fetch<T = any>(
  path: string,
  method: string,
  credential: GhlCredential,
  body?: unknown,
  /**
   * Injectable for tests, matching the convention `admissionsOps/sources/ghlClient.ts` already
   * used. Production never passes it, so the real `fetch` is the default and there is no way to
   * accidentally ship a stub.
   */
  fetchImpl: typeof fetch = fetch
): Promise<GhlV2Result<T>> {
  if (!credential?.token) {
    return { success: false, error: 'GHL v2 token not configured' };
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${credential.token}`,
    Version: await resolveVersion(),
    Accept: 'application/json',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  try {
    const response = await fetchImpl(`${GHL_V2_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const { parsed, text } = await readBody(response);

    if (!response.ok) {
      const message = messageFrom(response.status, parsed, text);
      // The path is logged; the token is not, and the path never carries it.
      console.error(JSON.stringify({
        level: 'error', service: 'backend', event: 'ghl_request_failed',
        outcome: 'failure',
        error_class: classifyError({ status: response.status, message }),
        context: { path: path.split('?')[0], method, status: response.status, account: credential.accountKey },
      }));
      emitFailureEvent({
        event_type: 'ghl_request_failed',
        outcome: 'failure',
        external_system: 'ghl',
        error_class: classifyError({ status: response.status, message }),
        metadata: { path: path.split('?')[0], method, message: message.slice(0, 200) },
      });
      return { success: false, error: message, status: response.status };
    }

    return { success: true, data: (parsed ?? undefined) as T, status: response.status };
  } catch (error: any) {
    const message = String(error?.message || 'request failed');
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'ghl_request_failed',
      outcome: 'failure', error_class: classifyError(error),
      context: { path: path.split('?')[0], method, account: credential.accountKey },
    }));
    emitFailureEvent({
      event_type: 'ghl_request_failed',
      outcome: 'failure',
      external_system: 'ghl',
      error_class: classifyError(error),
      metadata: { path: path.split('?')[0], method, message: message.slice(0, 200) },
    });
    return { success: false, error: message };
  }
}
