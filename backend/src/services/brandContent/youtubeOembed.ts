/**
 * Who owns a public YouTube video, from YouTube's public oEmbed endpoint (BE6.4, BCE-45).
 *
 * WHY oEMBED: the handoff must refuse a URL that is not on the brand's channel, and no YouTube API project or read scope
 * is approved (BCE-49 waits for the audit). oEmbed needs no key and no scope, and its answer carries `author_url`, the
 * channel's address. It is read only: one GET, nothing is ever written to YouTube.
 *
 * FAILURE (explicit set):
 *   - 200 with author_url              -> { kind: 'found', author_url }
 *   - 400 / 401 / 403 / 404            -> { kind: 'not_public' }: the video does not exist, is private, or is unlisted
 *                                         with embedding off. Not retried: the answer will not change on a retry.
 *   - timeout, network error, 429, 5xx -> retried once after 1 second, then thrown as UpstreamUnavailable (503 at the
 *                                         route). The producer pastes again later; nothing was recorded.
 *   - 200 without author_url, or not JSON -> thrown as ContractViolation.
 * Every call has a 10 second timeout. Every attempt is logged with its status and duration.
 */

export const OEMBED_URL = 'https://www.youtube.com/oembed';
export const OEMBED_TIMEOUT_MS = 10_000;
export const OEMBED_ATTEMPTS = 2;
const BACKOFF_MS = 1_000;

export type OembedResult = { kind: 'found'; author_url: string } | { kind: 'not_public' };
export type FetchLike = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<{ status: number; json(): Promise<unknown> }>;

export class OembedError extends Error {
  constructor(message: string, readonly error_class: 'UpstreamUnavailable' | 'ContractViolation') {
    super(message);
    this.name = error_class;
  }
}

const NOT_PUBLIC = new Set([400, 401, 403, 404]);

function log(level: 'info' | 'warn', outcome: string, context: Record<string, unknown>): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'brand_content', event: 'brand_content.youtube_oembed', outcome, context }));
}

export async function youtubeAuthor(
  videoUrl: string,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<OembedResult> {
  const url = `${OEMBED_URL}?format=json&url=${encodeURIComponent(videoUrl)}`;
  let last = 'no attempt';
  for (let attempt = 1; attempt <= OEMBED_ATTEMPTS; attempt += 1) {
    const started = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), OEMBED_TIMEOUT_MS);
    try {
      const res = await fetchImpl(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
      log('info', res.status === 200 ? 'success' : 'failure', { attempt, status: res.status, duration_ms: Date.now() - started });
      if (NOT_PUBLIC.has(res.status)) return { kind: 'not_public' };
      if (res.status === 200) {
        let body: unknown;
        try { body = await res.json(); } catch { throw new OembedError('YouTube answered with something that is not JSON.', 'ContractViolation'); }
        const author = (body as { author_url?: unknown } | null)?.author_url;
        if (typeof author !== 'string' || !author) throw new OembedError('YouTube did not say which channel owns the video.', 'ContractViolation');
        return { kind: 'found', author_url: author };
      }
      last = `status ${res.status}`;
    } catch (err) {
      if (err instanceof OembedError) throw err;
      const e = err as { name?: string };
      last = e?.name === 'AbortError' ? 'timeout' : (e?.name ?? 'network error');
      log('warn', 'failure', { attempt, error_class: last === 'timeout' ? 'TimeoutError' : 'UpstreamUnavailable', duration_ms: Date.now() - started });
    } finally {
      clearTimeout(timer);
    }
    if (attempt < OEMBED_ATTEMPTS) await sleep(BACKOFF_MS);
  }
  throw new OembedError(`Could not reach YouTube to check the channel (${last}). Try again in a minute.`, 'UpstreamUnavailable');
}
