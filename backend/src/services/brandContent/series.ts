import { addDays, isoWeekday } from './zonedTime';

/**
 * The video series registry (BE6.1, BCE-38). Pure: no I/O, no clock.
 *
 * The series live in the content program (`brand_content_programs.series`, seeded from the kit's brand_profile.json).
 * This module answers two questions for one week:
 *   1. which series fall on which day (cadence: weekly, every other week, N a week, around events), and
 *   2. which of the week's video slots get a brief, within what the producers can make.
 *
 * Capacity (M0 Q3, Ali chose A): today's producers make 4 Shorts a week and no long-form. The kit's 1 long-form plus
 * 5 Shorts waits until capacity grows. A video slot that gets no brief keeps its fallback format (text or image), as
 * the planner already does for a video slot without media.
 *
 * Which 4 (logged assumption, BE6.1): first a series that reuses a plan the producers already make (This Week in AI is
 * Short C of the Weekly Live Shorts, so it costs no new production), then real-host clips from the Monday session in
 * day order, then avatar series, then anything else. Within that, the avatar share and the real-host minimum from the
 * kit's avatar rules are kept: an avatar video beyond max_share of the week's briefs is dropped for the next one.
 */

export type Cadence = 'weekly' | 'every_other_week' | 'around_events' | { per_week: number };
export type Host = 'real' | 'avatar';
export type VideoFormat = 'short' | 'long_form';

export interface SeriesDef {
  key: string;
  name: string;
  host: Host;
  /** The kit's 'avatar_or_real': planned as avatar, a real-host take is the producer's call. */
  host_flexible: boolean;
  format: VideoFormat;
  seconds: [number, number];
  cadence: Cadence;
  days: string[];
  cta: string;
  /** Set when the series reuses a plan made elsewhere (This Week in AI: the Weekly Live Shorts, slot C). */
  existing_plan: string | null;
}

export interface Capacity { shorts: number; long_form: number }

/** M0 Q3 = A: fit the plan to the 4 Shorts a week Piyush and Sohail make today; no long-form yet. */
export const PRODUCER_CAPACITY: Capacity = { shorts: 4, long_form: 0 };

export interface AvatarRules { max_share: number; min_real_host: number }
export const DEFAULT_AVATAR_RULES: AvatarRules = { max_share: 0.5, min_real_host: 1 };

/** The Monday that starts the alternation of every-other-week series (week 0). Any Monday works; it only fixes the phase. */
export const ALTERNATION_ANCHOR = '2026-01-05';

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseCadence(raw: unknown): Cadence | null {
  if (raw === 'weekly' || raw === 'every_other_week' || raw === 'around_events') return raw;
  const m = typeof raw === 'string' ? /^(\d)_per_week$/.exec(raw) : null;
  return m ? { per_week: Number(m[1]) } : null;
}

/**
 * Reads the program's series list. An entry that cannot be read (no key, unknown cadence or host) is reported in
 * `problems` and left out rather than guessed at, so one bad edit cannot invent a video.
 */
export function parseSeries(raw: unknown): { series: SeriesDef[]; problems: string[] } {
  const series: SeriesDef[] = [];
  const problems: string[] = [];
  if (!Array.isArray(raw)) return { series, problems: raw == null ? [] : ['series is not a list'] };
  raw.forEach((r, i) => {
    if (!isRecord(r) || typeof r.key !== 'string' || !r.key) { problems.push(`series ${i + 1}: no key`); return; }
    const cadence = parseCadence(r.cadence);
    if (!cadence) { problems.push(`${r.key}: unknown cadence "${String(r.cadence)}"`); return; }
    const hostRaw = String(r.host ?? '');
    if (!['real', 'avatar', 'avatar_or_real'].includes(hostRaw)) { problems.push(`${r.key}: unknown host "${hostRaw}"`); return; }
    const days = (Array.isArray(r.youtube_days) ? r.youtube_days : r.youtube_day ? [r.youtube_day] : [])
      .map(String).filter((d) => DAY_KEYS.includes(d));
    const range = Array.isArray(r.seconds) ? r.seconds : Array.isArray(r.minutes) ? r.minutes.map((m) => Number(m) * 60) : [30, 90];
    const lo = Number(range[0]); const hi = Number(range[1] ?? range[0]);
    series.push({
      key: r.key,
      name: typeof r.name === 'string' && r.name ? r.name : r.key,
      host: hostRaw === 'real' ? 'real' : 'avatar',
      host_flexible: hostRaw === 'avatar_or_real',
      format: r.format === 'long_form' ? 'long_form' : 'short',
      seconds: [Number.isFinite(lo) ? lo : 30, Number.isFinite(hi) ? hi : 90],
      cadence,
      days,
      cta: typeof r.cta === 'string' ? r.cta : 'none',
      existing_plan: typeof r.existing_plan === 'string' ? r.existing_plan : null,
    });
  });
  return { series, problems };
}

/** Whole weeks from the alternation anchor to this week's Monday (negative before it). */
export function weekIndex(monday: string): number {
  if (isoWeekday(monday) !== 0) throw new RangeError(`${monday} is not a Monday`);
  const ms = Date.parse(`${monday}T00:00:00Z`) - Date.parse(`${ALTERNATION_ANCHOR}T00:00:00Z`);
  return Math.round(ms / (7 * 86_400_000));
}

/**
 * Does the series run in this week? weekly and N-a-week: every week. every_other_week: series that share a day
 * take turns (the first listed runs on even weeks, the second on odd weeks); a series alone on its day runs on even
 * weeks. around_events: never by the calendar (an event adds it by hand).
 */
export function runsThisWeek(s: SeriesDef, all: readonly SeriesDef[], monday: string): boolean {
  if (s.cadence === 'around_events') return false;
  if (s.cadence !== 'every_other_week') return true;
  const partners = all.filter((x) => x.cadence === 'every_other_week' && x.days.some((d) => s.days.includes(d)));
  const phase = Math.max(0, partners.findIndex((x) => x.key === s.key)) % 2;
  return ((weekIndex(monday) % 2) + 2) % 2 === phase;
}

/** The dates a series falls on in the week starting `monday`. */
export function seriesDates(s: SeriesDef, all: readonly SeriesDef[], monday: string): string[] {
  if (!runsThisWeek(s, all, monday)) return [];
  const dates = s.days.map((d) => addDays(monday, DAY_KEYS.indexOf(d)));
  const n = typeof s.cadence === 'object' ? s.cadence.per_week : 1;
  return dates.slice(0, n);
}

/** One video slot of the week as the grid names it (the program's slot_grid entry, with its date). */
export interface VideoSlotIn {
  local_date: string;
  slot_key: string;
  day: string;
  source: string | null;
  label: string | null;
  cta_audience: string | null;
}

export interface VideoPick extends VideoSlotIn { series: SeriesDef; rank: number }
export interface VideoDrop extends VideoSlotIn { series_key: string | null; why: string }
export interface WeekVideoPlan { picks: VideoPick[]; drops: VideoDrop[] }

const CLIP_SOURCE = /^monday_session\.(clip_|promo)/;

/**
 * Which series a video slot carries this week. 'series.a|series.b' alternates by cadence; a Monday-session clip or
 * promo is a real-host build clip. Null when the slot names no series this engine knows.
 */
export function seriesForSlot(slot: VideoSlotIn, all: readonly SeriesDef[], monday: string): SeriesDef | null {
  const src = slot.source ?? '';
  const named = src.split('|').map((p) => p.trim()).filter((p) => p.startsWith('series.')).map((p) => p.slice('series.'.length));
  if (named.length) {
    const candidates = named.map((k) => all.find((s) => s.key === k)).filter((s): s is SeriesDef => !!s);
    return candidates.find((s) => runsThisWeek(s, all, monday)) ?? null;
  }
  if (CLIP_SOURCE.test(src)) return all.find((s) => s.host === 'real' && s.format === 'short' && s.cadence !== 'around_events') ?? null;
  return null;
}

function rankOf(slot: VideoSlotIn, s: SeriesDef): number {
  if (s.existing_plan) return 0;
  if (s.host === 'real' && /^monday_session\.clip_/.test(slot.source ?? '')) return 1;
  if (s.host === 'avatar') return 2;
  return 3;
}

/**
 * The week's video plan: every video slot either gets a brief (a pick) or keeps its fallback (a drop, with why).
 * Picks never exceed the capacity per format, keep the avatar share at or under max_share, and keep at least
 * min_real_host real-host videos when any real-host slot exists. Deterministic: the same week gives the same picks,
 * so a second run writes the same briefs.
 */
export function planWeekVideos(
  slots: readonly VideoSlotIn[], all: readonly SeriesDef[], monday: string,
  capacity: Capacity = PRODUCER_CAPACITY, avatar: AvatarRules = DEFAULT_AVATAR_RULES,
): WeekVideoPlan {
  const drops: VideoDrop[] = [];
  const candidates: VideoPick[] = [];
  for (const slot of slots) {
    const s = seriesForSlot(slot, all, monday);
    if (!s) { drops.push({ ...slot, series_key: null, why: 'no series runs in this slot this week' }); continue; }
    candidates.push({ ...slot, series: s, rank: rankOf(slot, s) });
  }
  candidates.sort((a, b) => a.rank - b.rank || a.local_date.localeCompare(b.local_date) || a.slot_key.localeCompare(b.slot_key));

  const cap = (f: VideoFormat) => (f === 'long_form' ? capacity.long_form : capacity.shorts);
  const total = Math.max(0, capacity.shorts) + Math.max(0, capacity.long_form);
  const maxAvatar = Math.floor(total * avatar.max_share);
  const realAvailable = candidates.filter((c) => c.series.host === 'real' && cap(c.series.format) > 0).length;
  const keepForReal = Math.min(avatar.min_real_host, realAvailable);

  const picks: VideoPick[] = [];
  const used: Record<VideoFormat, number> = { short: 0, long_form: 0 };
  let avatars = 0;
  let reals = 0;
  for (const c of candidates) {
    const f = c.series.format;
    const drop = (why: string) => drops.push({ ...c, series_key: c.series.key, why });
    if (cap(f) <= 0) { drop(f === 'long_form' ? 'no long-form capacity yet (M0 Q3)' : 'no Shorts capacity'); continue; }
    if (used[f] >= cap(f)) { drop(`over the ${cap(f)} ${f === 'long_form' ? 'long-form' : 'Shorts'} a week the producers can make (M0 Q3)`); continue; }
    if (c.series.host === 'avatar') {
      if (avatars >= maxAvatar) { drop(`avatar share would pass ${Math.round(avatar.max_share * 100)}% of the week's videos`); continue; }
      const left = cap(f) - used[f];
      if (reals < keepForReal && left <= keepForReal - reals) { drop('the place is kept for a real-host video'); continue; }
      avatars += 1;
    } else {
      reals += 1;
    }
    used[f] += 1;
    picks.push(c);
  }
  return { picks, drops };
}
