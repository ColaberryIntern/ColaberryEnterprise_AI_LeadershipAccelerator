/**
 * socialHttp - the HTTP transport for the X and TikTok adapters and their token renewals.
 *
 * Same contract as youtubeHttp (which predates it and is left alone): one function per network,
 * injected, so every adapter and token getter stays network-free under test. The network name is
 * a parameter only so a timeout reads "X did not respond", not "Google did not respond".
 *
 * EVERY CALL HAS A TIMEOUT. The worker claims a job before calling an adapter, so a hung socket
 * holds that claim and the post neither publishes nor dead-letters. API calls get 20 s; a byte
 * transfer passes its own `timeoutMs`.
 *
 * A timeout or a dropped connection throws `SocialTransportError`. What that means is the
 * caller's decision: before a post is created it is a plain transient failure; at the step that
 * creates the post it is an UNKNOWN outcome, which each adapter handles through its ledger.
 *
 * Nothing here logs. Requests carry bearer tokens and form bodies carry refresh tokens.
 */

export const SOCIAL_TIMEOUT_MS = 20_000;

export interface SocialHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface SocialHttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** Buffer: sent as bytes. string: sent as-is (form bodies). Anything else: JSON-encoded. */
  body?: unknown;
  timeoutMs?: number;
}

export type SocialHttp = (input: SocialHttpRequest) => Promise<SocialHttpResponse>;

export class SocialTransportError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'SocialTransportError';
  }
}

function encode(body: unknown): BodyInit | undefined {
  if (body === undefined) return undefined;
  if (Buffer.isBuffer(body)) return new Uint8Array(body);
  if (typeof body === 'string') return body;
  return JSON.stringify(body);
}

export function makeSocialHttp(network: string, timeoutMs: number = SOCIAL_TIMEOUT_MS): SocialHttp {
  return async ({ method, url, headers, body, timeoutMs: perCall }): Promise<SocialHttpResponse> => {
    const budget = perCall ?? timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);
    try {
      const res = await fetch(url, { method, headers, body: encode(body), signal: controller.signal });
      const flat: Record<string, string> = {};
      res.headers.forEach((value, key) => { flat[key.toLowerCase()] = value; });
      // Both networks answer JSON on success and on API errors; a gateway failure may be HTML or
      // empty. Keep the status, which is what the adapters classify on.
      const raw = await res.text();
      let parsed: unknown = raw;
      if (raw !== '') {
        try { parsed = JSON.parse(raw); } catch { parsed = { message: raw.slice(0, 500) }; }
      }
      return { status: res.status, headers: flat, body: parsed };
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        throw new SocialTransportError(`${network} did not respond within ${budget} ms.`, err);
      }
      throw new SocialTransportError(`The request to ${network} failed before a response arrived.`, err);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** The OAuth token endpoint's error shape, `{ error: "invalid_grant", error_description }`, shared by X and TikTok. */
export function oauthError(body: unknown): { reason: string | null; message: string | null } {
  const b = body as Record<string, unknown> | null;
  if (b && typeof b.error === 'string' && b.error !== '') {
    return { reason: b.error, message: typeof b.error_description === 'string' ? b.error_description.slice(0, 300) : null };
  }
  return { reason: null, message: null };
}
