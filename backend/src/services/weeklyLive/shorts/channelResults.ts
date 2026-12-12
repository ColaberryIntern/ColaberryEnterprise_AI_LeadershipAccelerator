import { youtubeGet } from '../../composer/youtubeClient';
import { channelUploadIds, median, videosById, type ApiGet, type Video } from '../demand/youtubeApi';
import type { ShortRole } from './shortMix';

/**
 * What our own Shorts actually did, read from the channel rather than remembered.
 *
 * Why this exists: on 2026-12-10 Piyush argued that Shorts built on characters we invent lose the
 * viewer before the call to action, and the only way to answer him was to read the channel by hand in
 * a throwaway script that a temp-folder cleanup deletes. That argument recurs every week, so the read
 * belongs in the repo where a plan can cite it.
 *
 * THE FORMAT IS NOT INFERRED FROM THE TITLE. A first version of this module classified each Short by
 * matching its title, and on the real 26-Short capture it left 14 unplaced and then put the
 * invented-character group ABOVE the channel median - the opposite of the answer the same data gives
 * when a human reads each title. A grouping that can invert the conclusion is worse than no grouping,
 * so the role has to be supplied by whoever knows it: the plan, which assigns every Short a role
 * (viral_parody, new_test_parody, ai_news, class_topic) before it is ever made. A Short with no stored
 * plan is 'unrecorded' and is reported as such rather than guessed at.
 *
 * The other limit, stated up front: THESE ARE VIEWS, NOT RETENTION. Piyush's argument is really about
 * where people swipe away, and the Data API does not carry watch time. Reading that needs the YouTube
 * Analytics API, which needs OAuth as the channel owner; production holds YOUTUBE_API_KEY and no OAuth
 * credentials, so watch time is unreadable today. Nothing here pretends otherwise.
 *
 * Quota: one unit per page of uploads plus one per 50 videos, so a four-month read is about 8 units out
 * of the 10,000 a day the key allows, shared with the composer, openclaw and video health.
 */

/** The plan's own taxonomy, plus the honest answer for a Short that was never planned here. */
export type Role = ShortRole | 'unrecorded';
export const UNRECORDED: Role = 'unrecorded';

export interface ShortResult {
  id: string;
  url: string;
  title: string;
  /** null when the channel hides the count. A hidden count is never read as zero. */
  views: number | null;
  ageDays: number;
  seconds: number;
  role: Role;
}

export interface RoleRow {
  role: Role;
  count: number;
  /** null when every Short in the group hides its view count. */
  median: number | null;
  best: ShortResult | null;
  worst: ShortResult | null;
}

export interface Breakdown {
  /** Every Short the read covered, newest first. */
  shorts: ShortResult[];
  /** The median across every Short with a readable count: the line a role is above or below. */
  channelMedian: number | null;
  rows: RoleRow[];
  /** How many had no stored role. A large share means the rows describe a small corner of the channel. */
  unrecorded: number;
}

/** What the caller knows: which role each video id was planned as. Anything absent is 'unrecorded'. */
export type RoleLookup = (videoId: string, title: string) => Role | null;

const toResult = (v: Video, roleOf: RoleLookup): ShortResult => ({
  id: v.id,
  url: `https://www.youtube.com/shorts/${v.id}`,
  title: v.title,
  views: v.views,
  ageDays: v.ageDays,
  seconds: v.seconds,
  role: roleOf(v.id, v.title) ?? UNRECORDED,
});

/** Highest and lowest readable view count in a group. A Short with a hidden count is never the best. */
function edges(group: readonly ShortResult[]): { best: ShortResult | null; worst: ShortResult | null } {
  const known = group.filter((s) => s.views !== null);
  if (!known.length) return { best: null, worst: null };
  const sorted = [...known].sort((a, b) => (b.views as number) - (a.views as number));
  return { best: sorted[0], worst: sorted[sorted.length - 1] };
}

/** PURE. The per-role picture over an already-read list: newest first inside, strongest role first. */
export function roleBreakdown(shorts: readonly ShortResult[]): Breakdown {
  const byAge = [...shorts].sort((a, b) => a.ageDays - b.ageDays);
  const channelMedian = median(byAge.map((s) => s.views));

  const groups = new Map<Role, ShortResult[]>();
  for (const s of byAge) {
    const g = groups.get(s.role) ?? [];
    g.push(s);
    groups.set(s.role, g);
  }

  const rows: RoleRow[] = [...groups.entries()].map(([role, group]) => ({
    role,
    count: group.length,
    median: median(group.map((s) => s.views)),
    ...edges(group),
  }));
  // Strongest first, and a group whose counts are all hidden sorts last rather than as a zero.
  rows.sort((a, b) => (b.median ?? -1) - (a.median ?? -1));

  return { shorts: byAge, channelMedian, rows, unrecorded: groups.get(UNRECORDED)?.length ?? 0 };
}

/**
 * How each role did against the channel, in the plan's own voice. It says "views" rather than
 * "performance" because views is what was measured, and it never reports a role as a result when the
 * only group is the one we know nothing about.
 */
export function resultLines(b: Breakdown): string[] {
  if (b.channelMedian === null) return ['No Short on the channel has a readable view count, so there is nothing to compare.'];
  const out = [`Channel median across ${b.shorts.length} Shorts: ${b.channelMedian} views.`];
  const known = b.rows.filter((r) => r.role !== UNRECORDED);
  if (!known.length) {
    out.push(`None of these ${b.shorts.length} Shorts has a stored plan, so the channel median is the only honest number here.`);
    return out;
  }
  for (const r of known) {
    if (r.median === null) {
      out.push(`${r.role}: ${r.count} Shorts, every view count hidden.`);
      continue;
    }
    const side = r.median >= b.channelMedian ? 'above' : 'below';
    out.push(`${r.role}: ${r.count} Shorts, median ${r.median} views, ${side} the channel median.`);
  }
  if (b.unrecorded) out.push(`${b.unrecorded} of ${b.shorts.length} Shorts have no stored plan and are left out of the rows above.`);
  return out;
}

export interface ReadOptions {
  /** How far back to read. Older Shorts were made under different habits and dilute the comparison. */
  withinDays?: number;
  /** Pages of 50 uploads to walk. Four covers roughly a year of this channel's cadence. */
  maxPages?: number;
}

const NONE: RoleLookup = () => null;

/**
 * Read our own Shorts off the channel, newest first. Throws rather than returning an empty list when
 * the API refuses, because "no Shorts" and "the key is wrong" must not look the same to the caller.
 */
export async function readOurShorts(channelId: string, get: ApiGet, now: number, opts: ReadOptions = {}, roleOf: RoleLookup = NONE): Promise<ShortResult[]> {
  const withinDays = opts.withinDays ?? 120;
  const ids = await channelUploadIds(channelId, get, opts.maxPages ?? 4);
  const videos = await videosById(ids, get, now, 'short');
  return videos
    .filter((v) => v.ageDays <= withinDays)
    .map((v) => toResult(v, roleOf))
    .sort((a, b) => a.ageDays - b.ageDays);
}

/** The whole read in one call: what our Shorts did, and what that says about the roles we planned. */
export async function readChannelResults(channelId: string, get: ApiGet, now: number, opts: ReadOptions = {}, roleOf: RoleLookup = NONE): Promise<Breakdown> {
  return roleBreakdown(await readOurShorts(channelId, get, now, opts, roleOf));
}

/**
 * A channel id is 24 characters beginning UC. Checked rather than trusted, because an id that is
 * almost right becomes an almost-right playlist id and comes back as a channel with no uploads, which
 * reads exactly like a channel that has none.
 */
export const isChannelId = (s: string): boolean => /^UC[A-Za-z0-9_-]{22}$/.test(s);

/** The channel this reads when the caller does not name one. Null when unset or malformed. */
export function configuredChannelId(): string | null {
  const v = String(process.env.WEEKLY_LIVE_CHANNEL_ID || '').trim();
  return isChannelId(v) ? v : null;
}

export interface ChannelResultsDeps {
  get?: ApiGet;
  now?: number;
  /** How a video id becomes the role it was planned as. Omitted, every Short comes back unrecorded. */
  roleOf?: RoleLookup;
}
export interface ChannelResults extends Breakdown { channelId: string; readAt: string; lines: string[] }

/** The read as a caller wants it: the breakdown, the sentences, and when it was read. */
export async function runChannelResults(input: { channelId: string } & ReadOptions, deps: ChannelResultsDeps = {}): Promise<ChannelResults> {
  const { get = youtubeGet, now = Date.now(), roleOf = NONE } = deps;
  const breakdown = await readChannelResults(input.channelId, get, now, input, roleOf);
  return { ...breakdown, channelId: input.channelId, readAt: new Date(now).toISOString(), lines: resultLines(breakdown) };
}
