import { ProviderPublishError } from './socialProviderAdapter';
import type { SocialHttp, SocialHttpResponse } from './socialHttp';

/**
 * xApi - the X API v2 calls the X adapter makes, and how their failures are classified.
 *
 *   uploadImage  POST https://api.x.com/2/media/upload   (JSON, base64 `media`, `media_category`)
 *   createPost   POST https://api.x.com/2/tweets          (text, media.media_ids, poll)
 *
 * The v1.1 upload endpoint (upload.twitter.com) is deprecated; the v2 one takes a one-shot JSON
 * body for images and GIFs and needs the `media` OAuth scope (docs.x.com/x-api/media/upload-media,
 * checked 2026-12-30). Video needs the chunked initialize/append/finalize flow, which is not
 * built: the adapter refuses video in validate().
 *
 * ERROR CLASSES (what the worker reads as `permanent`):
 *   401                                   -> permanent `auth_failed`: the token was just renewed,
 *                                            so the grant itself is gone; reconnect the account
 *   402, or 403 naming credits / payment  -> permanent `x_credits_exhausted`: the X API is
 *                                            prepaid pay-per-use; retrying spends nothing and
 *                                            fixes nothing until someone tops up
 *   403 duplicate content                 -> permanent `x_duplicate_content`: X itself refused a
 *                                            second identical post (a safety net under the ledger)
 *   429, 5xx                              -> transient
 *   other 4xx                             -> permanent
 */

export const X_API = 'https://api.x.com/2';
const CREDITS_RE = /credit|payment|billing|spend cap|usage cap|insufficient funds/i;

export function xErrorDetail(body: unknown): { title: string | null; detail: string | null } {
  const b = body as any;
  const first = Array.isArray(b?.errors) ? b.errors[0] : null;
  const title = typeof b?.title === 'string' ? b.title : (typeof first?.title === 'string' ? first.title : null);
  const raw = [b?.detail, first?.detail, first?.message, b?.message].find((v) => typeof v === 'string');
  return { title, detail: typeof raw === 'string' ? raw.slice(0, 300) : null };
}

export function classifyX(res: SocialHttpResponse, step: string): ProviderPublishError {
  const { title, detail } = xErrorDetail(res.body);
  const said = detail ? `: ${detail}` : '';
  const text = `${title ?? ''} ${detail ?? ''}`;
  if (res.status === 401) {
    return new ProviderPublishError(`X rejected the account's sign-in at ${step}${said}. Reconnect the X account on the Brands page.`, true, 'auth_failed', 401);
  }
  if (res.status === 402 || (res.status === 403 && CREDITS_RE.test(text))) {
    return new ProviderPublishError(`X refused ${step} because the API credits are used up or billing is not set up${said}. Top up the X developer account's prepaid credits, then retry from the queue.`, true, 'x_credits_exhausted', res.status);
  }
  if (res.status === 403 && /duplicate/i.test(text)) {
    return new ProviderPublishError(`X refused ${step} as duplicate content${said}. The same text is already posted on this account.`, true, 'x_duplicate_content', 403);
  }
  if (res.status === 429 || res.status >= 500) {
    return new ProviderPublishError(`X was unavailable or rate-limited at ${step} (HTTP ${res.status})${said}. It will retry later.`, false, `http_${res.status}`, res.status);
  }
  const code = title ? title.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase().slice(0, 60) : `http_${res.status}`;
  return new ProviderPublishError(`X refused ${step} (HTTP ${res.status})${said}.`, true, code, res.status);
}

export function mediaCategoryFor(mimeType: string): 'tweet_image' | 'tweet_gif' {
  return mimeType === 'image/gif' ? 'tweet_gif' : 'tweet_image';
}

/** Upload one image; returns X's media id. Not a post: re-uploading on a retry creates nothing public. */
export async function uploadImage(http: SocialHttp, token: string, bytes: Buffer, mimeType: string): Promise<string> {
  const res = await http({
    method: 'POST',
    url: `${X_API}/media/upload`,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: { media: bytes.toString('base64'), media_category: mediaCategoryFor(mimeType) },
  });
  if (res.status >= 400) throw classifyX(res, 'image upload');
  const id = (res.body as any)?.data?.id;
  if (typeof id !== 'string' || id === '') {
    throw new ProviderPublishError('X accepted the image upload but returned no media id.', false, 'x_no_media_id', res.status);
  }
  return id;
}

export interface CreatePostInput {
  text: string;
  mediaIds: string[];
  poll: { options: string[]; durationMinutes: number } | null;
}

export function createPostBody(input: CreatePostInput): Record<string, unknown> {
  const body: Record<string, unknown> = { text: input.text };
  if (input.mediaIds.length > 0) body.media = { media_ids: input.mediaIds };
  if (input.poll) body.poll = { options: input.poll.options, duration_minutes: input.poll.durationMinutes };
  return body;
}

/** The raw create call. The adapter owns what a transport error at this step means. */
export async function createPost(http: SocialHttp, token: string, input: CreatePostInput): Promise<SocialHttpResponse> {
  return http({
    method: 'POST',
    url: `${X_API}/tweets`,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: createPostBody(input),
  });
}
