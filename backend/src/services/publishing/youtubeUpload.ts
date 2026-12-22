import { ProviderPublishError } from './socialProviderAdapter';
import { googleError, YOUTUBE_UPLOAD_TIMEOUT_MS, type YoutubeHttp, type YoutubeHttpResponse } from './youtubeHttp';
import type { YoutubeVideoMeta } from './youtubeMeta';

/**
 * youtubeUpload - the wire sequence for one YouTube video, kept apart from the adapter class.
 *
 *   1. findExistingUpload  look for this job's tag on the channel's 10 most recent uploads
 *   2. startSession        POST the metadata, get a resumable upload URL (Location header)
 *   3. sendBytes           PUT the file to that URL, get the video id
 *
 * IDEMPOTENCY. YouTube has no idempotency key, and a timed-out PUT may have landed. Every upload
 * carries a tag derived from the publishing job id (`jobTag`), and step 1 runs before every
 * attempt: if a video with that tag is already on the channel, the receipt is built from it and
 * nothing is uploaded. Cost is 3 quota units against the upload's ~1,600, so it is not skipped on
 * the first attempt either - a worker restart mid-upload looks like a first attempt.
 * KNOWN GAP: a just-finished upload can take a short while to appear in the uploads playlist, so
 * a retry inside that window could still duplicate. The worker's backoff is longer than that
 * window in practice; it is documented rather than pretended away.
 *
 * ERROR CLASSES (what the worker reads as `permanent`):
 *   400, 404, 403 forbidden/insufficient scope  -> permanent (the request or the grant is wrong)
 *   401                                       -> permanent: the token was just refreshed, so the
 *                                                grant itself is gone; reconnect the channel
 *   403 quotaExceeded / rate limits, 429, 5xx  -> transient: the same request can succeed later
 */

const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const TRANSIENT_403 = new Set(['quotaExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'uploadLimitExceeded']);

export interface UploadInput {
  token: string;
  meta: YoutubeVideoMeta;
  description: string;
  jobTag: string;
  bytes: Buffer;
  mimeType: string;
}

export interface UploadResult {
  videoId: string;
  privacy: string;
  reused: boolean;
  steps: string[];
}

/** A tag YouTube accepts (letters and digits) that identifies one publishing job. */
export function jobTagFor(jobId: string): string {
  return `cbjob${jobId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16).toLowerCase()}`;
}

export function classify(res: YoutubeHttpResponse, step: string): ProviderPublishError {
  const { reason, message } = googleError(res.body);
  const detail = message ? `: ${message}` : '';
  const code = reason ?? `http_${res.status}`;
  if (res.status === 401) {
    return new ProviderPublishError(`YouTube rejected the channel's sign-in at ${step}${detail}. Reconnect the YouTube channel on the Brands page.`, true, 'auth_failed', 401);
  }
  if (res.status === 403 && reason && TRANSIENT_403.has(reason)) {
    return new ProviderPublishError(`YouTube quota or rate limit hit at ${step}${detail}. It will retry later.`, false, reason, 403);
  }
  if (res.status === 429 || res.status >= 500) {
    return new ProviderPublishError(`YouTube was unavailable at ${step} (HTTP ${res.status})${detail}.`, false, code, res.status);
  }
  return new ProviderPublishError(`YouTube refused ${step} (HTTP ${res.status})${detail}.`, true, code, res.status);
}

async function getJson(http: YoutubeHttp, token: string, url: string, step: string): Promise<any> {
  const res = await http({ method: 'GET', url, headers: { Authorization: `Bearer ${token}` } });
  if (res.status >= 400) throw classify(res, step);
  return res.body;
}

/** The video already uploaded for this job, if any. */
export async function findExistingUpload(
  http: YoutubeHttp,
  token: string,
  jobTag: string,
): Promise<{ videoId: string; privacy: string } | null> {
  const channels = await getJson(http, token, `${API}/channels?part=contentDetails&mine=true`, 'channel lookup');
  const uploads = channels?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (typeof uploads !== 'string') return null;
  const list = await getJson(http, token, `${API}/playlistItems?part=contentDetails&maxResults=10&playlistId=${encodeURIComponent(uploads)}`, 'recent uploads');
  const ids: string[] = (Array.isArray(list?.items) ? list.items : [])
    .map((i: any) => i?.contentDetails?.videoId)
    .filter((id: unknown): id is string => typeof id === 'string');
  if (ids.length === 0) return null;
  const videos = await getJson(http, token, `${API}/videos?part=snippet,status&id=${ids.map(encodeURIComponent).join(',')}`, 'recent upload details');
  const hit = (Array.isArray(videos?.items) ? videos.items : [])
    .find((v: any) => Array.isArray(v?.snippet?.tags) && v.snippet.tags.includes(jobTag));
  return hit ? { videoId: String(hit.id), privacy: String(hit.status?.privacyStatus ?? 'unknown') } : null;
}

export async function uploadVideo(http: YoutubeHttp, input: UploadInput): Promise<UploadResult> {
  const steps: string[] = [];
  const existing = await findExistingUpload(http, input.token, input.jobTag);
  steps.push('duplicate_check');
  if (existing) return { ...existing, reused: true, steps: [...steps, 'reused_existing'] };

  const session = await http({
    method: 'POST',
    url: UPLOAD,
    headers: {
      Authorization: `Bearer ${input.token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': input.mimeType,
      'X-Upload-Content-Length': String(input.bytes.length),
    },
    body: {
      snippet: {
        title: input.meta.title,
        description: input.description,
        tags: [...input.meta.tags, input.jobTag],
        categoryId: input.meta.categoryId,
      },
      status: { privacyStatus: input.meta.privacy, selfDeclaredMadeForKids: input.meta.madeForKids },
    },
  });
  if (session.status >= 400) throw classify(session, 'upload start');
  const location = session.headers.location;
  if (!location) {
    throw new ProviderPublishError('YouTube accepted the upload start but returned no upload URL.', false, 'no_upload_url', session.status);
  }
  steps.push('session_started');

  const put = await http({
    method: 'PUT',
    url: location,
    headers: { Authorization: `Bearer ${input.token}`, 'Content-Type': input.mimeType },
    body: input.bytes,
    timeoutMs: YOUTUBE_UPLOAD_TIMEOUT_MS,
  });
  if (put.status >= 400) throw classify(put, 'video upload');
  const id = (put.body as any)?.id;
  if (typeof id !== 'string') {
    // Transient on purpose: the bytes may have landed, and the retry's duplicate check finds it.
    throw new ProviderPublishError('YouTube finished the upload but returned no video id.', false, 'no_video_id', put.status);
  }
  steps.push('bytes_sent');
  return { videoId: id, privacy: String((put.body as any)?.status?.privacyStatus ?? input.meta.privacy), reused: false, steps };
}
