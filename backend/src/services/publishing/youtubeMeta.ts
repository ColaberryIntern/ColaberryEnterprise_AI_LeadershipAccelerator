/**
 * youtubeMeta - what a YouTube upload says about itself: title, description, tags, privacy.
 *
 * Pure: no I/O, no clock. The worker calls `youtubeVideoMeta` while building a payload, and the
 * adapter re-checks the result in `validate`, so a title YouTube would refuse is caught in the
 * composer rather than after a 1,600-unit upload attempt.
 *
 * WHERE THE VALUES COME FROM. A content variant has no title column, so YouTube's fields live in
 * `content_variants.metadata.youtube` = { title?, tags?, privacy?, categoryId?, madeForKids? }.
 * Anything not set falls back: the title to the content item's title, privacy to PRIVATE.
 *
 * PRIVACY IS PRIVATE UNLESS THE AUDIT HAS PASSED. Google locks every video uploaded from an
 * unaudited API project to private, whatever the request asks for. Asking for "public" and
 * getting "private" would leave a receipt that lies about what the audience can see, so until
 * `YOUTUBE_API_AUDITED=true` is set the request itself says private and the receipt records that
 * the operator's choice was overridden.
 *
 * Limits are YouTube Data API v3 `videos.insert` (checked 2026-12-22): title 1-100 characters,
 * description up to 5,000 bytes, tags 500 characters in total, and neither title nor description
 * may contain `<` or `>`.
 */

export type YoutubePrivacy = 'private' | 'unlisted' | 'public';

export interface YoutubeVideoMeta {
  title: string;
  tags: string[];
  privacy: YoutubePrivacy;
  /** True when the operator asked for unlisted/public and the unaudited project forced private. */
  privacyForced: boolean;
  categoryId: string;
  madeForKids: boolean;
}

export const YOUTUBE_TITLE_MAX = 100;
export const YOUTUBE_DESCRIPTION_MAX_BYTES = 5000;
export const YOUTUBE_TAGS_MAX_CHARS = 500;
/** Education. Colaberry's channels publish teaching content; overridable per variant. */
export const YOUTUBE_DEFAULT_CATEGORY = '27';

const PRIVACIES: readonly YoutubePrivacy[] = ['private', 'unlisted', 'public'];

export function youtubeAudited(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.YOUTUBE_API_AUDITED?.trim().toLowerCase() === 'true';
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

/**
 * Resolve the upload metadata from the item title and the variant's metadata blob. Never throws:
 * a malformed blob falls back field by field, and `youtubeMetaProblems` reports what is still
 * unsendable.
 */
export function youtubeVideoMeta(
  itemTitle: string | null | undefined,
  variantMetadata: Record<string, unknown> | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): YoutubeVideoMeta {
  const raw = (variantMetadata && typeof variantMetadata.youtube === 'object' && variantMetadata.youtube !== null)
    ? variantMetadata.youtube as Record<string, unknown>
    : {};
  const title = asString(raw.title) ?? asString(itemTitle) ?? '';
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map(asString).filter((t): t is string => t !== null)
    : [];
  const requested = PRIVACIES.includes(raw.privacy as YoutubePrivacy) ? raw.privacy as YoutubePrivacy : 'private';
  const audited = youtubeAudited(env);
  const privacy: YoutubePrivacy = audited ? requested : 'private';
  return {
    title,
    tags,
    privacy,
    privacyForced: !audited && requested !== 'private',
    categoryId: asString(raw.categoryId) ?? YOUTUBE_DEFAULT_CATEGORY,
    madeForKids: raw.madeForKids === true,
  };
}

/** Total length YouTube counts for tags: each tag, plus 2 for quotes when it contains a space, plus commas. */
export function tagsLength(tags: readonly string[]): number {
  if (tags.length === 0) return 0;
  return tags.reduce((sum, t) => sum + t.length + (t.includes(' ') ? 2 : 0), 0) + (tags.length - 1);
}

/** Every reason YouTube would refuse this metadata. Empty when it is sendable. */
export function youtubeMetaProblems(meta: YoutubeVideoMeta, description: string): string[] {
  const reasons: string[] = [];
  if (meta.title === '') reasons.push('A YouTube video needs a title. Give the post a title, or set one on the YouTube variant.');
  if (meta.title.length > YOUTUBE_TITLE_MAX) reasons.push(`YouTube titles are at most ${YOUTUBE_TITLE_MAX} characters; this one is ${meta.title.length}.`);
  if (/[<>]/.test(meta.title)) reasons.push('YouTube titles cannot contain < or >.');
  if (/[<>]/.test(description)) reasons.push('YouTube descriptions cannot contain < or >.');
  const bytes = Buffer.byteLength(description, 'utf8');
  if (bytes > YOUTUBE_DESCRIPTION_MAX_BYTES) reasons.push(`YouTube descriptions are at most ${YOUTUBE_DESCRIPTION_MAX_BYTES} bytes; this one is ${bytes}.`);
  const tl = tagsLength(meta.tags);
  if (tl > YOUTUBE_TAGS_MAX_CHARS) reasons.push(`YouTube allows ${YOUTUBE_TAGS_MAX_CHARS} characters of tags in total; these are ${tl}.`);
  return reasons;
}
