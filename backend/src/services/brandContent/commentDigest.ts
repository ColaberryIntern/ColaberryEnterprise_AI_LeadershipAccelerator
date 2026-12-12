import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

/**
 * Comment digest (BE6.4, BCE-47): once a day, the brand's recent posts and videos as links, so Ali can open each one and
 * reply to comments himself.
 *
 * READ ONLY, LINKS ONLY. The engine never replies, never posts and never reads comment text: no YouTube read scope is
 * approved (BCE-49 waits for the API audit) and no LinkedIn comment read scope exists (Build Contract correction). So the
 * digest lists where to look, not what was said. This module has no write path at all: it runs two SELECTs, and a test
 * checks its source holds no INSERT, UPDATE, DELETE or POST.
 *
 * WHEN: inside the evening approval email (approvalDigest.ts), which goes once per brand per day. A day with no post
 * tomorrow sends no email, so that day's digest is skipped; the next email lists the same window again (7 days), so
 * nothing is lost.
 *
 * WHAT: videos recorded as published on YouTube (video_briefs, BE6.4 handoff) and live LinkedIn posts with a permalink
 * (external_publications, through the brand's content items), published in the last 7 days, newest first, at most 10.
 * FAILURE: a failed read throws to the digest, which logs it and sends the email without this section.
 */

export const COMMENT_WINDOW_DAYS = 7;
export const COMMENT_LINKS_MAX = 10;

export interface CommentLink { network: 'youtube' | 'linkedin'; label: string; url: string; published_at: string }

interface Row { network: 'youtube' | 'linkedin'; label: string | null; url: string; published_at: Date | string }

/** Newest first, de-duplicated by URL, capped. Pure. */
export function commentLinks(rows: readonly Row[], max: number = COMMENT_LINKS_MAX): CommentLink[] {
  const seen = new Set<string>();
  return rows
    .map((r) => ({ network: r.network, label: (r.label ?? '').trim() || (r.network === 'youtube' ? 'Video' : 'Post'), url: r.url, published_at: new Date(r.published_at).toISOString() }))
    .filter((r) => r.url && !seen.has(r.url) && seen.add(r.url))
    .sort((a, b) => b.published_at.localeCompare(a.published_at))
    .slice(0, max);
}

/** The digest section lines. Empty when there is nothing to look at. */
export function commentSection(links: readonly CommentLink[]): string[] {
  if (links.length === 0) return [];
  const out = ['', `Comments to read and answer yourself (the engine never replies): ${links.length} from the last ${COMMENT_WINDOW_DAYS} days.`];
  for (const l of links) out.push(`- ${l.network === 'youtube' ? 'YouTube' : 'LinkedIn'}, ${l.published_at.slice(0, 10)}, ${l.label}: ${l.url}`);
  return out;
}

export async function recentCommentLinks(brandId: string, now: Date = new Date()): Promise<CommentLink[]> {
  const since = new Date(now.getTime() - COMMENT_WINDOW_DAYS * 86_400_000);
  const rows = await sequelize.query<Row>(
    `SELECT 'youtube' AS network, series_name AS label, youtube_url AS url, youtube_published_at AS published_at
       FROM video_briefs
      WHERE brand_id = :brandId AND status = 'published' AND youtube_url IS NOT NULL AND youtube_published_at >= :since
     UNION ALL
     SELECT 'linkedin' AS network, ci.title AS label, ep.permalink AS url, ep.published_at
       FROM external_publications ep
       JOIN content_items ci ON ci.id = ep.content_item_id
      WHERE ci.brand_id = :brandId AND ep.provider LIKE 'linkedin%' AND ep.current_status = 'live'
        AND ep.permalink IS NOT NULL AND ep.published_at >= :since`,
    { replacements: { brandId, since }, type: QueryTypes.SELECT },
  );
  return commentLinks(rows);
}
