/**
 * The real HTTP transport for the YouTube adapter and the Google token refresh, in its own file so
 * both stay network-free under test. Mirrors linkedInHttp.ts.
 *
 * EVERY CALL HAS A TIMEOUT. The worker claims a job before calling an adapter, so a hung socket
 * holds that claim and the post neither publishes nor dead-letters. API calls get 20 s. The byte
 * transfer gets its own budget (`YOUTUBE_UPLOAD_TIMEOUT_MS`): a few hundred MB to Google's upload
 * host is a transfer, not an API call.
 *
 * A timeout throws `YoutubeTransportError`, which the adapter treats as TRANSIENT. A timed-out
 * upload may still have landed; the adapter's duplicate check (job tag on the channel's recent
 * uploads) is what stops the retry from posting the video twice.
 */

export const YOUTUBE_TIMEOUT_MS = 20_000;
export const YOUTUBE_UPLOAD_TIMEOUT_MS = 15 * 60_000;

export interface YoutubeHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface YoutubeHttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** Buffer: sent as bytes. string: sent as-is (form bodies). Anything else: JSON-encoded. */
  body?: unknown;
  timeoutMs?: number;
}

export type YoutubeHttp = (input: YoutubeHttpRequest) => Promise<YoutubeHttpResponse>;

export class YoutubeTransportError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'YoutubeTransportError';
  }
}

function encode(body: unknown): BodyInit | undefined {
  if (body === undefined) return undefined;
  if (Buffer.isBuffer(body)) return new Uint8Array(body);
  if (typeof body === 'string') return body;
  return JSON.stringify(body);
}

export function makeYoutubeHttp(timeoutMs: number = YOUTUBE_TIMEOUT_MS): YoutubeHttp {
  return async ({ method, url, headers, body, timeoutMs: perCall }): Promise<YoutubeHttpResponse> => {
    const budget = perCall ?? timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);
    try {
      const res = await fetch(url, { method, headers, body: encode(body), signal: controller.signal });
      const flat: Record<string, string> = {};
      res.headers.forEach((value, key) => { flat[key.toLowerCase()] = value; });
      // Google answers JSON on success and on API errors, but a gateway failure may be HTML or
      // empty. Keep the status, which is what the adapter classifies on.
      const raw = await res.text();
      let parsed: unknown = raw;
      if (raw !== '') {
        try { parsed = JSON.parse(raw); } catch { parsed = { message: raw.slice(0, 500) }; }
      }
      return { status: res.status, headers: flat, body: parsed };
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        throw new YoutubeTransportError(`Google did not respond within ${budget} ms.`, err);
      }
      throw new YoutubeTransportError('The request to Google failed before a response arrived.', err);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Google's error reason (`quotaExceeded`, `forbidden`, ...) and message, from either error shape. */
export function googleError(body: unknown): { reason: string | null; message: string | null } {
  const b = body as any;
  if (b && typeof b.error === 'object' && b.error !== null) {
    const first = Array.isArray(b.error.errors) ? b.error.errors[0] : null;
    return {
      reason: typeof first?.reason === 'string' ? first.reason : (typeof b.error.status === 'string' ? b.error.status : null),
      message: typeof b.error.message === 'string' ? b.error.message.slice(0, 300) : null,
    };
  }
  // OAuth token endpoint shape: { error: "invalid_grant", error_description: "..." }
  if (b && typeof b.error === 'string') {
    return { reason: b.error, message: typeof b.error_description === 'string' ? b.error_description.slice(0, 300) : null };
  }
  return { reason: null, message: typeof b?.message === 'string' ? b.message.slice(0, 300) : null };
}
