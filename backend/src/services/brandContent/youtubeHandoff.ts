import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { WorkflowError } from '../content/contentWorkflowService';
import { OembedError, youtubeAuthor, type OembedResult } from './youtubeOembed';
import type { YoutubePackage } from './youtubePackage';

/**
 * YouTube handoff (BE6.4, BCE-45; 08_YOUTUBE_AND_AVATAR.md "Handoff publish for YouTube").
 *
 * The producer uploads the delivered master to YouTube by hand from the package (BE6.3), following the checklist below,
 * then pastes the published URL back. The brief becomes 'published' only when:
 *   1. the URL is a YouTube video URL (watch, shorts, live or youtu.be, with an 11-character video id),
 *   2. the brand's YouTube channel is set (brand_youtube_channels; the approver sets it on the producer page), and
 *   3. YouTube's public oEmbed answer says the video is on that channel.
 * Nothing here posts to YouTube or reads comments; the only call is one read-only oEmbed GET (youtubeOembed.ts).
 *
 * IDEMPOTENT: pasting the same video again on the same brief answers `already` and writes nothing. A different video on
 * a published brief is refused (409); the same video on two briefs is refused by uq_video_briefs_brand_youtube.
 * The write is one UPDATE guarded on status = 'delivered', so two pastes at once publish once.
 *
 * FAILURE: a malformed URL 400; no channel set 409; not public 422; wrong channel 422; YouTube unreachable 503 (paste
 * again later, nothing was written); a brief not delivered, cancelled or changed under the paste 409.
 */

export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);

export interface ParsedVideo { video_id: string; url: string }

/** A YouTube video URL, normalized to https://www.youtube.com/watch?v=<id>, or null. */
export function parseYoutubeVideoUrl(raw: string): ParsedVideo | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();
  if (!YT_HOSTS.has(host)) return null;
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1] ?? null;
  else if (u.pathname === '/watch') id = u.searchParams.get('v');
  else {
    const m = /^\/(shorts|live)\/([^/]+)/.exec(u.pathname);
    id = m ? m[2] : null;
  }
  return id && VIDEO_ID.test(id) ? { video_id: id, url: `https://www.youtube.com/watch?v=${id}` } : null;
}

/**
 * A channel's identity from its address: '@handle' (lower case) or a 'UC...' channel id. Accepts a full URL
 * (youtube.com/@handle, /channel/UC...) or a bare @handle. Null when it is neither.
 */
export function channelIdentity(raw: string): string | null {
  const s = raw.trim();
  const bare = /^@([A-Za-z0-9._-]{3,30})$/.exec(s);
  if (bare) return `@${bare[1].toLowerCase()}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (!YT_HOSTS.has(u.hostname.toLowerCase()) || u.hostname.toLowerCase() === 'youtu.be') return null;
  const handle = /^\/@([A-Za-z0-9._-]{3,30})(?:\/|$)/.exec(u.pathname);
  if (handle) return `@${handle[1].toLowerCase()}`;
  const id = /^\/channel\/(UC[A-Za-z0-9_-]{22})(?:\/|$)/.exec(u.pathname);
  return id ? id[1] : null;
}

export interface ChecklistStep { step: string; value: string | null }

/** What the producer does on YouTube, in order, with the exact values from the package. */
export function handoffChecklist(pkg: YoutubePackage): ChecklistStep[] {
  return [
    { step: 'Upload the master MP4 to the brand channel', value: null },
    { step: 'Title', value: pkg.title },
    { step: 'Description', value: pkg.description },
    { step: 'Tags', value: pkg.tags.join(', ') },
    { step: 'Playlist', value: pkg.playlist ?? 'None' },
    { step: 'Thumbnail', value: pkg.thumbnail_brief },
    { step: 'Altered or synthetic content', value: pkg.altered_or_synthetic ? 'Yes' : 'No' },
    { step: 'Made for kids', value: 'No' },
    ...(pkg.chapters.length ? [{ step: 'Chapters are in the description; move the times to the real cut', value: null }] : []),
    { step: 'Publish, then paste the video URL back here', value: null },
    ...(pkg.pinned_comment ? [{ step: 'On the published video, add this comment and pin it', value: pkg.pinned_comment }] : []),
  ];
}

export interface HandoffBrief { id: string; status: string; youtube_video_id: string | null; youtube_url: string | null }

export interface HandoffStore {
  get(brandId: string, briefId: string): Promise<HandoffBrief | null>;
  channel(brandId: string): Promise<{ handle: string; channel_url: string } | null>;
  publish(brandId: string, briefId: string, video: ParsedVideo, by: string | null): Promise<boolean>;
}

export interface RecordInput { brandId: string; briefId: string; url: string; actorAdminId: string | null }
export interface RecordOutcome { brief_id: string; youtube_url: string; youtube_video_id: string; already: boolean }

export async function recordYoutubeUrl(
  input: RecordInput,
  store: HandoffStore = sqlHandoffStore,
  author: (videoUrl: string) => Promise<OembedResult> = (u) => youtubeAuthor(u),
): Promise<RecordOutcome> {
  const video = parseYoutubeVideoUrl(input.url);
  if (!video) throw new WorkflowError('That is not a YouTube video link. Paste the address of the published video (youtube.com/watch, /shorts or youtu.be).', 400, 'InvalidYoutubeUrl');
  const brief = await store.get(input.brandId, input.briefId);
  if (!brief) throw new WorkflowError('Brief not found', 404, 'BriefNotFound');
  const done = (already: boolean): RecordOutcome => ({ brief_id: brief.id, youtube_url: video.url, youtube_video_id: video.video_id, already });
  if (brief.status === 'published') {
    if (brief.youtube_video_id === video.video_id) return done(true);
    throw new WorkflowError('This brief is already published with a different video.', 409, 'AlreadyPublished');
  }
  if (brief.status !== 'delivered') throw new WorkflowError('Attach the master before recording the YouTube link.', 409, 'NotDelivered');

  const channel = await store.channel(input.brandId);
  if (!channel) throw new WorkflowError('The brand\'s YouTube channel is not set yet. The approver sets it on this page first.', 409, 'NoChannel');
  let owner: OembedResult;
  try { owner = await author(video.url); } catch (err) {
    if (err instanceof OembedError) throw new WorkflowError(err.message, err.error_class === 'UpstreamUnavailable' ? 503 : 502, err.error_class);
    throw err;
  }
  if (owner.kind === 'not_public') throw new WorkflowError('YouTube does not show this video publicly yet. Publish it (public), then paste the link again.', 422, 'VideoNotPublic');
  if (channelIdentity(owner.author_url) !== channel.handle) {
    throw new WorkflowError(`That video is not on the brand's channel (${channel.channel_url}).`, 422, 'WrongChannel');
  }
  try {
    if (!(await store.publish(input.brandId, input.briefId, video, input.actorAdminId))) {
      throw new WorkflowError('This brief changed while the link was checked. Reload and look again.', 409, 'BriefChanged');
    }
  } catch (err) {
    const e = err as { name?: string; parent?: { constraint?: string } };
    if (e?.name === 'SequelizeUniqueConstraintError' || e?.parent?.constraint === 'uq_video_briefs_brand_youtube') {
      throw new WorkflowError('That video is already recorded on another brief.', 409, 'DuplicateVideo');
    }
    throw err;
  }
  return done(false);
}

export async function setYoutubeChannel(brandId: string, url: string, by: string | null, store: Pick<ChannelWriter, 'set'> = sqlChannelWriter): Promise<{ handle: string; channel_url: string }> {
  const handle = channelIdentity(url);
  if (!handle) throw new WorkflowError('Paste the channel address, like https://www.youtube.com/@YourChannel.', 400, 'InvalidChannelUrl');
  // YouTube's oEmbed names a video's channel by its @handle, never its UC id, so a UC address could never match a video.
  if (!handle.startsWith('@')) throw new WorkflowError('Use the channel\'s @handle address (https://www.youtube.com/@YourChannel), not the /channel/UC... address.', 400, 'InvalidChannelUrl');
  const channel_url = `https://www.youtube.com/${handle}`;
  await store.set(brandId, handle, channel_url, by);
  return { handle, channel_url };
}

interface ChannelWriter { set(brandId: string, handle: string, channelUrl: string, by: string | null): Promise<void> }

export const sqlChannelWriter: ChannelWriter = {
  async set(brandId, handle, channelUrl, by) {
    await sequelize.query(
      `INSERT INTO brand_youtube_channels (brand_id, handle, channel_url, set_by) VALUES (:brandId, :handle, :channelUrl, :by)
       ON CONFLICT (brand_id) DO UPDATE SET handle = EXCLUDED.handle, channel_url = EXCLUDED.channel_url, set_by = EXCLUDED.set_by, updated_at = NOW()`,
      { replacements: { brandId, handle, channelUrl, by }, type: QueryTypes.INSERT },
    );
  },
};

export const sqlHandoffStore: HandoffStore = {
  async get(brandId, briefId) {
    const rows = await sequelize.query<HandoffBrief>(
      `SELECT id, status, youtube_video_id, youtube_url FROM video_briefs WHERE id = :briefId AND brand_id = :brandId`,
      { replacements: { brandId, briefId }, type: QueryTypes.SELECT },
    );
    return rows[0] ?? null;
  },
  async channel(brandId) {
    const rows = await sequelize.query<{ handle: string; channel_url: string }>(
      `SELECT handle, channel_url FROM brand_youtube_channels WHERE brand_id = :brandId`,
      { replacements: { brandId }, type: QueryTypes.SELECT },
    );
    return rows[0] ?? null;
  },
  async publish(brandId, briefId, video, by) {
    const [, count] = await sequelize.query(
      `UPDATE video_briefs SET status = 'published', youtube_url = :url, youtube_video_id = :videoId, youtube_published_by = :by,
              youtube_published_at = NOW(), updated_at = NOW()
        WHERE id = :briefId AND brand_id = :brandId AND status = 'delivered'`,
      { replacements: { brandId, briefId, url: video.url, videoId: video.video_id, by }, type: QueryTypes.UPDATE },
    );
    return Number(count) > 0;
  },
};
