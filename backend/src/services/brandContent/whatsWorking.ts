import type { ClickRow, SignupRow } from './resultsStore';
import type { Published, Snapshot } from './performanceStore';
import { buildResults, count, latestNumbers, type Count } from './results';
import { addDays, isoWeekday, zonedToUtc } from './zonedTime';

/**
 * What's working (Release 5, W2): which kinds, pillars, formats and (pillar, source) groups of posts bring people.
 *
 * PURE. `evaluate(rows, W)` reads only the rows it is given and the week W (a Monday). Nothing here touches a database,
 * a clock or the network, so the same rows and week always give the same answer, and a past week's answer never moves:
 *
 *   - cutoff C = W+7 at 00:00 Central. Clicks and sign-ups count only before C; a booking counts with its sign-up (a
 *     booking row carries no time of its own); a snapshot counts only when it was captured before W+7.
 *   - window = posts published in [W-49 days 00:00 Central, C): the 8 weeks ending with week W.
 *
 * SCORE of a post = 25 booked + 10 sign-ups + 3 tracked clicks + 2 comments + 2 shares + 0.5 reactions. The first three use
 * results.ts's own rules (bots left out, a sign-up credited once to its last post). The network numbers come from the
 * latest snapshot before the cutoff; a post with none scores them as 0 and is marked `no_file`.
 *
 * VERDICT for a group needs 5 window posts in it, 10 in all, and a brand median above 0: `beats` at 1.5x the brand median
 * or more, `trails` at 0.5x or less, else `level`. Short of that it is `too_few` and nothing may act on it.
 *
 * Every figure keeps the ids behind it (a Count), so a sentence built from it can be traced back to the posts.
 */
export const TIME_ZONE = 'America/Chicago';
export const WINDOW_DAYS = 49;
export const MIN_GROUP_POSTS = 5;
export const MIN_WINDOW_POSTS = 10;
export const WEIGHTS = { booked: 25, signups: 10, clicks: 3, comments: 2, shares: 2, reactions: 0.5 } as const;

export type Dimension = 'post_kind' | 'pillar' | 'format' | 'pillar_source';
export const DIMENSIONS: readonly Dimension[] = ['post_kind', 'pillar', 'format', 'pillar_source'];
export type Verdict = 'beats' | 'trails' | 'level' | 'too_few';

export interface EvalRows { published: readonly Published[]; clicks: readonly ClickRow[]; signups: readonly SignupRow[]; snapshots: readonly Snapshot[] }

export interface PostScore {
  id: string; published_at: string; score: number;
  booked: Count; signups: Count; clicks: Count;
  comments: number; shares: number; reactions: number;
  /** (reactions + comments + shares) per 1,000 impressions; null without impressions. Reported only, never shown as 0. */
  rate: number | null;
  /** No snapshot before the cutoff: the network numbers scored as 0. */
  no_file: boolean;
  /** The snapshot row the comments, shares, reactions and rate came from, or null (no_file). */
  snapshot: string | null;
  post_kind: string | null; pillar: string | null; format: string | null; source: string | null;
  /** The grid position it went out in (`thu.pm`), or null for a composer post. */
  slot: string | null;
}

export interface Group { dimension: Dimension; value: string; posts: Count; median: number; verdict: Verdict }

export interface Evaluation {
  week: string; window_start: string; cutoff: string;
  /** Window posts, oldest first. */
  posts: PostScore[];
  window: Count;
  brand_median: number;
  /** Every group with at least one window post, by dimension order then value. */
  groups: Group[];
}

/** The middle value; with an even count, the mean of the two middle values. 0 for none. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function verdictOf(groupPosts: number, windowPosts: number, groupMedian: number, brandMedian: number): Verdict {
  if (groupPosts < MIN_GROUP_POSTS || windowPosts < MIN_WINDOW_POSTS || brandMedian <= 0) return 'too_few';
  if (groupMedian >= 1.5 * brandMedian) return 'beats';
  if (groupMedian <= 0.5 * brandMedian) return 'trails';
  return 'level';
}

/** The value a post has for a dimension, or null (then it is in no group of that dimension). */
export function valueOf(p: PostScore, d: Dimension): string | null {
  if (d === 'pillar_source') return p.pillar && p.source ? `${p.pillar}|${p.source}` : null;
  return p[d];
}

function scorePosts(rows: EvalRows, from: number, cutoff: number, snapshotsBefore: string): PostScore[] {
  const posts = rows.published
    .filter((p) => p.subject.kind === 'post')
    .filter((p) => { const t = Date.parse(p.published_at); return t >= from && t < cutoff; })
    .sort((a, b) => a.published_at.localeCompare(b.published_at) || a.subject.id.localeCompare(b.subject.id));
  // Sorted, so the ids behind every Count (and a tie between two snapshots of the same day) never depend on row order.
  const clicks = rows.clicks.filter((c) => Date.parse(c.at) < cutoff).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  const signups = rows.signups.filter((s) => Date.parse(s.signed_up_at) < cutoff)
    .sort((a, b) => a.signed_up_at.localeCompare(b.signed_up_at) || a.lead_id - b.lead_id);
  const snapshots = rows.snapshots.filter((s) => s.captured_on < snapshotsBefore).sort((a, b) => a.id.localeCompare(b.id));
  const results = buildResults(posts, clicks, signups, snapshots);
  return posts.map((p, i) => {
    const line = results.rows[i];
    const n = latestNumbers(snapshots, p.subject);
    const [comments, shares, reactions] = [n?.comments ?? 0, n?.shares ?? 0, n?.reactions ?? 0];
    const impressions = n?.impressions ?? null;
    const score = WEIGHTS.booked * line.booked.n + WEIGHTS.signups * line.leads.n + WEIGHTS.clicks * line.clicks.n
      + WEIGHTS.comments * comments + WEIGHTS.shares * shares + WEIGHTS.reactions * reactions;
    return {
      id: p.subject.id, published_at: p.published_at, score, booked: line.booked, signups: line.leads, clicks: line.clicks,
      comments, shares, reactions, rate: impressions && impressions > 0 ? ((reactions + comments + shares) * 1000) / impressions : null,
      no_file: n === null, snapshot: n?.id ?? null, post_kind: p.post_kind ?? null, pillar: p.pillar, format: p.format, source: p.source ?? null, slot: p.slot ?? null,
    };
  });
}

export function evaluate(rows: EvalRows, week: string, timeZone: string = TIME_ZONE): Evaluation {
  if (isoWeekday(week) !== 0) throw new RangeError(`The week must start on a Monday, not ${week}`);
  const nextWeek = addDays(week, 7);
  const from = zonedToUtc(addDays(week, -WINDOW_DAYS), '00:00', timeZone);
  const cutoff = zonedToUtc(nextWeek, '00:00', timeZone);
  const posts = scorePosts(rows, from.getTime(), cutoff.getTime(), nextWeek);
  const brandMedian = median(posts.map((p) => p.score));
  const groups: Group[] = [];
  for (const dimension of DIMENSIONS) {
    const byValue = new Map<string, PostScore[]>();
    for (const p of posts) {
      const v = valueOf(p, dimension);
      if (v !== null) byValue.set(v, [...(byValue.get(v) ?? []), p]);
    }
    for (const value of [...byValue.keys()].sort()) {
      const mine = byValue.get(value) ?? [];
      const m = median(mine.map((p) => p.score));
      groups.push({ dimension, value, posts: count(mine.map((p) => p.id)), median: m, verdict: verdictOf(mine.length, posts.length, m, brandMedian) });
    }
  }
  return {
    week, window_start: from.toISOString(), cutoff: cutoff.toISOString(), posts, window: count(posts.map((p) => p.id)), brand_median: brandMedian, groups,
  };
}

/**
 * The beats and trails groups that held the same verdict in E(W) and E(W-7), each under its own cutoff. Kind, pillar and
 * format only: (pillar, source) is for the planner's order, never for a proposal or a sentence.
 */
export function twoWeeksRunning(rows: EvalRows, week: string, timeZone: string = TIME_ZONE): Array<{ now: Group; before: Group }> {
  const now = evaluate(rows, week, timeZone);
  const before = new Map(evaluate(rows, addDays(week, -7), timeZone).groups.map((g) => [`${g.dimension}:${g.value}`, g]));
  return now.groups
    .filter((g) => g.dimension !== 'pillar_source' && (g.verdict === 'beats' || g.verdict === 'trails'))
    .flatMap((g) => { const b = before.get(`${g.dimension}:${g.value}`); return b && b.verdict === g.verdict ? [{ now: g, before: b }] : []; });
}
