import { randomUUID } from 'crypto';
import { z } from 'zod';
import { youtubeGet } from '../../composer/youtubeClient';
import type { ApiGet } from '../demand/youtubeApi';
import { judgeBuzz, judgeStory, LIKE_OURS_DAYS, NEWS_MAX_DAYS, TOPIC_DAYS, topicMatcher, type BuzzVerdict, type FoundVideo, type StoryProof } from './buzzRules';

/**
 * Runs Ali's buzz rules against YouTube (buzzRules.ts has the rules). Reads go through the app's one
 * YouTube client: explicit timeout, capped retries, key never logged.
 *
 * Quota: the key is shared (10,000 units a day). A search is 100 units and a stats read is 1, so one buzz
 * check (the topic plus up to MAX_LIKE_OURS_QUERIES joke searches) is at most 400 units, and one C check
 * (up to MAX_STORIES stories) at most 600.
 *
 * Failure modes: YouTube unreachable or over quota throws (the caller shows "could not reach YouTube"
 * and nothing is stored, so retrying later is safe); a reply in an unexpected shape throws
 * ContractViolation and is never read as "no videos". Read-only: nothing here writes anywhere.
 */
export const MAX_LIKE_OURS_QUERIES = 3;
export const MAX_STORIES = 6;
const PER_SEARCH = 25;
const DAY_MS = 86_400_000;

const SearchItem = z.object({ id: z.object({ videoId: z.string().optional() }) });
const VideoItem = z.object({
  id: z.string(),
  snippet: z.object({ title: z.string(), channelTitle: z.string(), publishedAt: z.string(), description: z.string().optional() }),
  statistics: z.object({ viewCount: z.string().regex(/^\d+$/).optional() }).optional(),
});
function items<T extends z.ZodType>(body: unknown, item: T): z.infer<T>[] {
  const p = z.object({ items: z.array(item) }).safeParse(body);
  if (!p.success) throw Object.assign(new Error('YouTube API reply had an unexpected shape'), { name: 'ContractViolation' });
  return p.data.items as z.infer<T>[];
}

/** The most-viewed videos (Shorts included) for a query, published in the last `days`. 101 units. */
export async function searchByViews(q: string, days: number, get: ApiGet, now: number): Promise<FoundVideo[]> {
  const ids = items(await get('search', { part: 'id', type: 'video', q, order: 'viewCount', relevanceLanguage: 'en',
    publishedAfter: new Date(now - days * DAY_MS).toISOString(), maxResults: String(PER_SEARCH) }), SearchItem)
    .flatMap((s) => (s.id.videoId ? [s.id.videoId] : []));
  if (!ids.length) return [];
  return items(await get('videos', { part: 'snippet,statistics', id: ids.join(','), maxResults: String(PER_SEARCH) }), VideoItem).map((v) => ({
    id: v.id, url: `https://www.youtube.com/watch?v=${v.id}`, title: v.snippet.title, channel: v.snippet.channelTitle,
    description: (v.snippet.description || '').slice(0, 500), publishedAt: v.snippet.publishedAt,
    views: v.statistics?.viewCount === undefined ? null : Number(v.statistics.viewCount),
    ageDays: Math.floor((now - Date.parse(v.snippet.publishedAt)) / DAY_MS),
  }));
}

const log = (event: string, outcome: 'success' | 'failure', started: number, context: Record<string, unknown>, e?: unknown) => {
  const line = { timestamp: new Date().toISOString(), level: outcome === 'success' ? 'info' : 'error', service: 'backend', event, correlation_id: randomUUID(),
    duration_ms: Date.now() - started, outcome, ...(e ? { error_class: e instanceof Error ? e.name : 'Unknown' } : {}), context };
  (outcome === 'success' ? console.log : console.error)(JSON.stringify(line));
};

export interface BuzzRequest { topic: string; names: string[]; likeOursQueries: string[] }
export interface BuzzResult extends BuzzVerdict { topicName: string; checkedAt: string; searches: number }

export async function runBuzzCheck(req: BuzzRequest, get: ApiGet = youtubeGet, now = Date.now()): Promise<BuzzResult> {
  const t0 = Date.now();
  const matcher = topicMatcher(req.names.length ? req.names : [req.topic]);
  const queries = req.likeOursQueries.slice(0, MAX_LIKE_OURS_QUERIES);
  try {
    const topicVideos = await searchByViews(req.topic, TOPIC_DAYS, get, now);
    const likeOurs: FoundVideo[] = [];
    for (const q of queries) likeOurs.push(...await searchByViews(q, LIKE_OURS_DAYS, get, now));
    const verdict = judgeBuzz(topicVideos, likeOurs, matcher);
    log('weekly_live.buzz_check', 'success', t0, { topic: req.topic, pass: verdict.pass, topic_meeting: verdict.topic.meeting, like_ours_meeting: verdict.likeOurs.meeting, searches: 1 + queries.length });
    return { ...verdict, topicName: req.topic, checkedAt: new Date(now).toISOString(), searches: 1 + queries.length };
  } catch (e) {
    log('weekly_live.buzz_check', 'failure', t0, { topic: req.topic }, e);
    throw e;
  }
}

export interface StoryRequest { label: string; query: string; names: string[] }

/** C's proof: one search per story over the last NEWS_MAX_DAYS days; judgeStory prefers the fresh ones. */
export async function runStoryProof(stories: StoryRequest[], get: ApiGet = youtubeGet, now = Date.now()): Promise<StoryProof[]> {
  const t0 = Date.now();
  try {
    const out: StoryProof[] = [];
    for (const s of stories.slice(0, MAX_STORIES)) {
      out.push(judgeStory(s.label, await searchByViews(s.query, NEWS_MAX_DAYS, get, now), topicMatcher(s.names.length ? s.names : [s.query])));
    }
    log('weekly_live.story_proof', 'success', t0, { stories: out.length, passing: out.filter((s) => s.pass).length });
    return out;
  } catch (e) {
    log('weekly_live.story_proof', 'failure', t0, { stories: stories.length }, e);
    throw e;
  }
}
