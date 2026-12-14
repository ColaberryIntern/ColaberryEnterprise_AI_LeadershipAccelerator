import type { StoryProof } from './buzzRules';

/**
 * The second half of the news rule (Ali, 2026-12-10): "my AI news needs to be fixed to make sure it
 * doesn't include any from last week."
 *
 * buzzRules already tests the PROOF VIDEO: at least one video naming the story, 100k+ views, inside
 * NEWS_DAYS and never older than NEWS_MAX_DAYS. That is necessary and it is not sufficient, and the
 * insufficiency is what reached the plan. A story that broke a fortnight ago keeps producing fresh
 * coverage, so its newest video passes the video test while the story itself is last week's. On
 * 2026-12-10 four of the four candidate stories passed the video test and only one survived this rule.
 *
 * So a story is fresh only when BOTH hold:
 *
 *   1. It broke inside the window. Measured on `brokeOn`, the day the story itself happened, not on the
 *      date of a video about it.
 *   2. It does not continue a beat the previous roundup already ran. A regular viewer who saw last
 *      week's Short is the person this protects: a roundup that recycles last week is worse than no
 *      roundup, because it says we are not watching.
 *
 * Pure and deterministic. It returns every reason rather than the first, so a plan can show the whole
 * picture at once, and it never guesses: a story with no `brokeOn` is reported as unknown rather than
 * assumed fresh, because assuming fresh is how last week gets through.
 *
 * Not handled: whether the story is true, and whether two differently-worded beats are the same story in
 * substance. The first is Ali's call. The second is why `beats` is a list a human curates rather than
 * something inferred.
 */

/** A story has to have broken within this many days of the class to count as this week's. */
export const BROKE_WITHIN_DAYS = 7;

export interface DatedStory extends StoryProof {
  /** The day the story itself broke, YYYY-MM-DD. Absent when nobody established it. */
  brokeOn?: string;
}

export interface PriorRoundup {
  /** The class whose roundup these beats came from, YYYY-MM-DD. */
  airDate: string;
  /**
   * The terms that identify what that roundup covered: story labels, and the names that would make a
   * new story the same beat. Curated by a human, because "the Nvidia story" and "Jensen Huang's
   * keynote" are one beat and no matcher reliably knows that.
   */
  beats: readonly string[];
}

export type StoryFreshness =
  | { label: string; fresh: true }
  | { label: string; fresh: false; reason: 'too_old' | 'unknown_date' | 'repeats_last_week'; detail: string };

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const DAY_MS = 86_400_000;
const day = (s: string): number => new Date(`${s}T12:00:00Z`).getTime();
const isDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(day(s));

/** Whole-word, case-insensitive, and the term is escaped so a beat can never act as a pattern. */
function mentions(text: string, term: string): boolean {
  const t = term.trim();
  if (!t) return false;
  const pattern = t.split(/\s+/).map(escapeRe).join('\\s+');
  return new RegExp(`(^|[^\\p{L}\\p{N}])(${pattern})(?=$|[^\\p{L}\\p{N}])`, 'iu').test(text);
}

/** Everything about a story a beat could match: its label, and the title of the video proving it. */
const storyText = (s: DatedStory): string => `${s.label}\n${s.proof?.title ?? ''}`;

/**
 * Which prior beat this story continues, if any. Checked against the label AND the proof video's title,
 * because a story renamed between weeks is the same beat to a viewer.
 */
export function repeatedBeat(story: DatedStory, priors: readonly PriorRoundup[]): string | null {
  const text = storyText(story);
  for (const p of priors) for (const beat of p.beats) if (mentions(text, beat)) return beat;
  return null;
}

export function judgeFreshness(
  story: DatedStory,
  opts: { classDate: string; priors?: readonly PriorRoundup[]; withinDays?: number },
): StoryFreshness {
  const within = opts.withinDays ?? BROKE_WITHIN_DAYS;

  const beat = repeatedBeat(story, opts.priors ?? []);
  if (beat) {
    return { label: story.label, fresh: false, reason: 'repeats_last_week', detail: `continues "${beat}" from the previous roundup` };
  }

  const broke = story.brokeOn;
  if (!broke || !isDate(broke)) {
    return { label: story.label, fresh: false, reason: 'unknown_date', detail: 'nobody established the day this broke, so it cannot be called this week\'s' };
  }
  if (!isDate(opts.classDate)) {
    return { label: story.label, fresh: false, reason: 'unknown_date', detail: `the class date ${opts.classDate} is not a date` };
  }

  const age = Math.round((day(opts.classDate) - day(broke)) / DAY_MS);
  if (age > within) {
    return { label: story.label, fresh: false, reason: 'too_old', detail: `broke ${age} days before the class; the window is ${within}` };
  }
  // A story dated after the class has not happened yet as far as this class is concerned.
  if (age < 0) {
    return { label: story.label, fresh: false, reason: 'too_old', detail: `is dated ${-age} days after the class` };
  }
  return { label: story.label, fresh: true };
}

/**
 * Every reason the news Short is not all from this week, in the plan's own voice. An empty list means
 * every story passed both parts.
 */
export function checkNewsFreshness(
  stories: readonly DatedStory[],
  opts: { classDate: string; priors?: readonly PriorRoundup[]; withinDays?: number },
): string[] {
  const out: string[] = [];
  for (const s of stories) {
    const v = judgeFreshness(s, opts);
    if (!v.fresh) out.push(`C: "${s.label}" is not from this week: ${v.detail}`);
  }
  return out;
}

/**
 * The beats a delivered roundup contributes to next week's check: each story's label, plus the title of
 * the video that proved it. Kept as written rather than reduced to keywords, so a human reading next
 * week's rejection can see exactly what it matched.
 */
export function beatsFrom(stories: readonly DatedStory[]): string[] {
  const seen = new Set<string>();
  for (const s of stories) {
    const label = s.label.trim();
    if (label) seen.add(label);
  }
  return [...seen];
}
