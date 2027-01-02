import { ProviderPublishError } from './socialProviderAdapter';
import type { SocialHttp, SocialHttpResponse } from './socialHttp';

/**
 * tiktokApi - the Content Posting API v2 calls for one Direct Post video, and their errors.
 *
 *   creatorInfo   POST /v2/post/publish/creator_info/query/   privacy options, max duration
 *   initPost      POST /v2/post/publish/video/init/           source FILE_UPLOAD -> publish_id, upload_url
 *   uploadChunks  PUT  <upload_url>, in order, Content-Range  206 per chunk, 201 when complete
 *   fetchStatus   POST /v2/post/publish/status/fetch/         PROCESSING_UPLOAD .. PUBLISH_COMPLETE / FAILED
 * (developers.tiktok.com/doc/content-posting-api-reference-direct-post, -query-creator-info,
 * -get-video-status and content-posting-api-media-transfer-guide; checked 2026-12-30.)
 *
 * TikTok reports failure two ways: an HTTP error, or HTTP 200 with `error.code` other than "ok"
 * (creator_info answers `spam_risk_too_many_posts` with a 200). Both are checked on every call.
 *
 * ERROR CLASSES:
 *   access_token_invalid (401)                         -> permanent `auth_failed`
 *   rate_limit_exceeded, spam_risk_too_many_posts,
 *   reached_active_user_cap, 429, 5xx                   -> transient
 *   everything else (scope_not_authorized, privacy
 *   mismatch, unaudited client, banned, invalid_param)  -> permanent, code = TikTok's code
 */

export const TIKTOK_API = 'https://open.tiktokapis.com/v2';
export const TIKTOK_UPLOAD_TIMEOUT_MS = 10 * 60_000;
/** TikTok's minimum chunk is 5 MB and its maximum 64 MB; 10 MB keeps each PUT short. */
export const TIKTOK_CHUNK_BYTES = 10 * 1024 * 1024;
const TRANSIENT_CODES = new Set(['rate_limit_exceeded', 'spam_risk_too_many_posts', 'reached_active_user_cap', 'internal_error']);

export function tiktokErrorOf(body: unknown): { code: string; message: string | null } | null {
  const e = (body as any)?.error;
  if (!e || typeof e !== 'object' || typeof e.code !== 'string' || e.code === 'ok') return null;
  return { code: e.code, message: typeof e.message === 'string' ? e.message.slice(0, 300) : null };
}

export function classifyTiktok(res: SocialHttpResponse, step: string): ProviderPublishError | null {
  const err = tiktokErrorOf(res.body);
  if (res.status < 400 && !err) return null;
  const said = err?.message ? `: ${err.message}` : '';
  const code = err?.code ?? `http_${res.status}`;
  if (code === 'access_token_invalid' || (res.status === 401 && code !== 'scope_not_authorized')) {
    return new ProviderPublishError(`TikTok rejected the account's sign-in at ${step}${said}. Reconnect the TikTok account on the Brands page.`, true, 'auth_failed', res.status);
  }
  if (TRANSIENT_CODES.has(code) || res.status === 429 || res.status >= 500) {
    return new ProviderPublishError(`TikTok is rate-limiting or unavailable at ${step} (${code})${said}. It will retry later.`, false, code, res.status);
  }
  if (code === 'unaudited_client_can_only_post_to_private_accounts') {
    return new ProviderPublishError(`TikTok refused ${step}: the app has not passed TikTok's audit, and unaudited apps may only post to private accounts${said}. Make the account private or finish the audit.`, true, code, res.status);
  }
  return new ProviderPublishError(`TikTok refused ${step} (${code})${said}.`, true, code, res.status);
}

async function call(http: SocialHttp, token: string, path: string, step: string, body: unknown): Promise<any> {
  const res = await http({
    method: 'POST',
    url: `${TIKTOK_API}${path}`,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body,
  });
  const failed = classifyTiktok(res, step);
  if (failed) throw failed;
  return (res.body as any)?.data ?? {};
}

export interface CreatorInfo {
  username: string | null;
  privacyOptions: string[];
  maxDurationSec: number | null;
}

export async function creatorInfo(http: SocialHttp, token: string): Promise<CreatorInfo> {
  const d = await call(http, token, '/post/publish/creator_info/query/', 'the creator lookup', {});
  return {
    username: typeof d.creator_username === 'string' ? d.creator_username : null,
    privacyOptions: Array.isArray(d.privacy_level_options) ? d.privacy_level_options.filter((p: unknown) => typeof p === 'string') : [],
    maxDurationSec: typeof d.max_video_post_duration_sec === 'number' ? d.max_video_post_duration_sec : null,
  };
}

/** Chunking per TikTok's rules: under one chunk -> one PUT; else floor(size/chunk) chunks, remainder in the last. */
export function chunkPlan(size: number, chunk: number = TIKTOK_CHUNK_BYTES): { chunkSize: number; count: number } {
  if (size <= chunk) return { chunkSize: size, count: 1 };
  return { chunkSize: chunk, count: Math.floor(size / chunk) };
}

export interface InitInput {
  caption: string;
  privacyLevel: string;
  videoSize: number;
  brandContent: boolean;
}

export async function initPost(http: SocialHttp, token: string, input: InitInput): Promise<{ publishId: string; uploadUrl: string }> {
  const plan = chunkPlan(input.videoSize);
  const d = await call(http, token, '/post/publish/video/init/', 'the post start', {
    post_info: {
      title: input.caption,
      privacy_level: input.privacyLevel,
      disable_comment: false,
      disable_duet: false,
      disable_stitch: false,
      // Paid partnership label when the post carries a paid-placement disclosure; every post here
      // promotes the brand's own business, which TikTok asks to be labelled as such.
      brand_content_toggle: input.brandContent,
      brand_organic_toggle: true,
    },
    source_info: { source: 'FILE_UPLOAD', video_size: input.videoSize, chunk_size: plan.chunkSize, total_chunk_count: plan.count },
  });
  if (typeof d.publish_id !== 'string' || typeof d.upload_url !== 'string') {
    throw new ProviderPublishError('TikTok started the post but returned no publish id or upload URL.', false, 'tiktok_no_upload_url', 200);
  }
  return { publishId: d.publish_id, uploadUrl: d.upload_url };
}

/** PUT the bytes in order. Never logs the upload URL: it is a bearer credential for an hour. */
export async function uploadChunks(http: SocialHttp, uploadUrl: string, bytes: Buffer, mimeType: string): Promise<number> {
  const { chunkSize, count } = chunkPlan(bytes.length);
  for (let i = 0; i < count; i++) {
    const first = i * chunkSize;
    const last = i === count - 1 ? bytes.length - 1 : first + chunkSize - 1;
    const res = await http({
      method: 'PUT',
      url: uploadUrl,
      headers: {
        'Content-Type': mimeType,
        'Content-Length': String(last - first + 1),
        'Content-Range': `bytes ${first}-${last}/${bytes.length}`,
      },
      body: bytes.subarray(first, last + 1),
      timeoutMs: TIKTOK_UPLOAD_TIMEOUT_MS,
    });
    if (res.status >= 400) throw classifyTiktok(res, `video upload (chunk ${i + 1} of ${count})`)!;
  }
  return count;
}

export interface PostStatus {
  status: string;
  failReason: string | null;
  postIds: string[];
}

export async function fetchStatus(http: SocialHttp, token: string, publishId: string): Promise<PostStatus> {
  const d = await call(http, token, '/post/publish/status/fetch/', 'the status check', { publish_id: publishId });
  return {
    status: typeof d.status === 'string' ? d.status : 'UNKNOWN',
    failReason: typeof d.fail_reason === 'string' ? d.fail_reason : null,
    // int64 ids: kept as strings so JSON number precision cannot corrupt them.
    postIds: Array.isArray(d.publicaly_available_post_id) ? d.publicaly_available_post_id.map((x: unknown) => String(x)) : [],
  };
}
