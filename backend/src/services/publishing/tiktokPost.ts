import { ProviderPublishError } from './socialProviderAdapter';
import { fetchStatus, type PostStatus } from './tiktokApi';
import type { SocialHttp } from './socialHttp';

/**
 * tiktokPost - the two decisions around a TikTok Direct Post that are not wire format:
 * who may see it (privacy) and when it counts as posted (status polling).
 *
 * PRIVACY IS SELF_ONLY UNLESS THE AUDIT HAS PASSED. TikTok: "all content posted by unaudited
 * clients will be restricted to private viewing mode". Asking for public and getting private would
 * leave a receipt that lies about the audience, so until `TIKTOK_API_AUDITED=true` the request
 * itself says SELF_ONLY and the receipt records `privacy_forced_private: true`. Mirrors YouTube's
 * forced-private rule (youtubeMeta).
 *
 * POSTED MEANS PUBLISH_COMPLETE. The upload finishing is not the post existing: TikTok processes
 * the video and can still fail it (duration, format, spam checks). The status is polled a bounded
 * number of times; still processing at the end is TRANSIENT, and the retry polls the SAME publish
 * id from the ledger instead of posting again.
 */

export const TIKTOK_STATUS_POLL_ATTEMPTS = 24;
export const TIKTOK_STATUS_POLL_INTERVAL_MS = 5_000;
/** TikTok's upload URL lives one hour; a publish still "uploading" after that can never finish. */
export const TIKTOK_UPLOAD_WINDOW_MS = 60 * 60_000;

const PRIVACY_PREFERENCE = ['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'];
const TRANSIENT_FAIL_REASONS = new Set(['internal', 'spam_risk_too_many_posts', 'video_pull_failed']);

export function tiktokAudited(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TIKTOK_API_AUDITED?.trim().toLowerCase() === 'true';
}

export interface TiktokPrivacy {
  level: string;
  /** True when the app is unaudited, so SELF_ONLY was used whatever the brand wanted. */
  forcedPrivate: boolean;
}

/** The widest audience the creator allows, or SELF_ONLY while unaudited. */
export function resolvePrivacy(options: readonly string[], audited: boolean): TiktokPrivacy {
  if (!audited) {
    if (options.includes('SELF_ONLY')) return { level: 'SELF_ONLY', forcedPrivate: true };
  } else {
    const best = PRIVACY_PREFERENCE.find((p) => options.includes(p));
    if (best) return { level: best, forcedPrivate: false };
  }
  throw new ProviderPublishError(
    `TikTok offers this account none of the privacy levels the platform may use (offered: ${options.join(', ') || 'none'}).`,
    true,
    'tiktok_no_privacy_option',
    null,
  );
}

export function failedStatusError(st: PostStatus): ProviderPublishError {
  const reason = st.failReason ?? 'unknown';
  if (reason === 'auth_removed') {
    return new ProviderPublishError('The TikTok account removed the app\'s access during the post. Reconnect the TikTok account on the Brands page.', true, 'auth_failed', null);
  }
  const transient = TRANSIENT_FAIL_REASONS.has(reason);
  return new ProviderPublishError(
    `TikTok failed the post (${reason}).${transient ? ' It will retry later.' : ' Check the video against TikTok\'s media requirements.'}`,
    !transient,
    `tiktok_${reason}`.slice(0, 80),
    null,
  );
}

/** Poll until PUBLISH_COMPLETE. FAILED throws by its reason; running out of attempts is transient. */
export async function waitForPublish(
  http: SocialHttp,
  token: string,
  publishId: string,
  sleep: (ms: number) => Promise<void>,
  attempts: number = TIKTOK_STATUS_POLL_ATTEMPTS,
): Promise<PostStatus> {
  for (let i = 0; i < attempts; i++) {
    const st = await fetchStatus(http, token, publishId);
    if (st.status === 'PUBLISH_COMPLETE') return st;
    if (st.status === 'FAILED') throw failedStatusError(st);
    if (st.status === 'SEND_TO_USER_INBOX') {
      throw new ProviderPublishError('TikTok sent this video to the account\'s inbox as a draft instead of posting it. Finish it in the TikTok app.', true, 'tiktok_sent_to_inbox', null);
    }
    if (i < attempts - 1) await sleep(TIKTOK_STATUS_POLL_INTERVAL_MS);
  }
  throw new ProviderPublishError(`TikTok is still processing the video after ${attempts} checks. The retry checks the same post again; it does not re-post.`, false, 'tiktok_still_processing', null);
}
