import { SHORT_ROLES, STORY_KINDS, checkShortMix, type PlannedShort, type Slot, type StoryKind } from '../shorts/shortMix';
import type { BuzzVerdict } from '../shorts/buzzRules';
import { checkNewsFreshness, type DatedStory, type PriorRoundup } from '../shorts/newsFreshness';
import type { ClipMark } from './clipOffsets';

/**
 * The content plan (WL6.1): the week's four Shorts for Piyush and Sohail, assembled from what the
 * pipeline already measured, then held against the contract in shortMix.ts.
 *
 * It assembles rather than writes. Every part that is a fact already lives in a table: C's four stories
 * come from the signals the research job dated and the buzz check proved, A and B's trends come from the
 * buzz watches re-checked nightly, D's subject is the chosen topic, and the clip offsets come from the
 * moments tapped during class. The parts that are judgement, a title and a closing line and the "make the
 * case" chart, are left empty on purpose and reported in toWrite.
 *
 * So a blank plan is a useful plan: it says exactly which four things are proven and which four sentences
 * a human still owes. That beats a blank page on a Monday night, which is what this replaced.
 *
 * Pure: no database, no clock beyond builtAt, no network. checkShortMix is the judge, and it was written
 * before this was (2026-12-01) and never called until now.
 *
 * The news rule has two halves and both run here. buzzRules dated the PROOF VIDEO, which a fortnight-old
 * story keeps passing because fresh coverage of it keeps appearing; newsFreshness dates the STORY and
 * rejects a beat the previous roundup already ran (Ali, 2026-12-10). A plan with no priors says so by
 * having nothing to check against, rather than by calling every story fresh.
 *
 * Failure modes handled: a missing story kind, a trend whose buzz check failed, fewer trends than slots,
 * and no clips at all are each a reported problem, not a thrown error, because a half-proven plan is
 * still worth reading. Not handled: whether a story is true, or whether a trend is funny. Those are
 * Ali's call and the contract does not pretend otherwise.
 */

export interface TrendCandidate {
  /** What the trend is called, as the buzz check searched for it. */
  label: string;
  buzz: BuzzVerdict;
}

export interface ContentPlanInput {
  sessionId: string;
  /** The class date, YYYY-MM-DD. */
  airDate: string;
  /** The week's class topic, from the chosen topic row. Only Short D may use it. */
  classTopic: string;
  /** Stories judged for C. A kind that is absent is reported, never invented. */
  stories?: Partial<Record<StoryKind, DatedStory>>;
  /**
   * The roundups this one must not repeat, newest first. Normally last week's; empty is allowed and
   * means the second half of the news rule has nothing to check against, which is the honest state for
   * the first class after the rule shipped.
   */
  priors?: readonly PriorRoundup[];
  /** Trend candidates for A and B. Only ones whose buzz check passed are taken. */
  trends?: readonly TrendCandidate[];
  clips?: readonly ClipMark[];
  /** Overrides builtAt, for tests. */
  now?: Date;
}

export interface ContentPlan {
  sessionId: string;
  airDate: string;
  classTopic: string;
  shorts: PlannedShort[];
  clips: ClipMark[];
  /** Echoed from the input so reviewPlan re-runs the same freshness check after a human edits copy. */
  priors: PriorRoundup[];
  /** Every problem checkShortMix found. Empty means the plan satisfies the contract. */
  problems: string[];
  /** One line per slot naming the copy a human still owes. Empty means nothing is outstanding. */
  toWrite: string[];
  /** True only when the contract passes and nothing is left to write. */
  ready: boolean;
  builtAt: string;
}

const SLOTS: readonly Slot[] = ['A', 'B', 'C', 'D'];

/** Blank copy fields, per slot, in the words the contract uses. D needs no ending and no chart. */
function missingCopy(s: PlannedShort): string[] {
  const out: string[] = [];
  if (!s.title.trim()) out.push('a title');
  if (s.slot !== 'D' && !s.ending.trim()) out.push('a closing line that lands on building with AI');
  if (s.slot === 'A' || s.slot === 'B') {
    if (!s.caseChart) out.push('a "make the case" chart');
  }
  return out;
}

function buildShort(slot: Slot, input: ContentPlanInput, passingTrends: readonly TrendCandidate[]): PlannedShort {
  const base: PlannedShort = {
    slot,
    role: SHORT_ROLES[slot],
    title: '',
    ending: '',
    usesClassTopic: slot === 'D',
  };
  if (slot === 'D') {
    base.title = input.classTopic.trim();
    return base;
  }
  if (slot === 'C') {
    const picked = input.stories ?? {};
    const stories = STORY_KINDS
      .map((kind) => {
        const proof = picked[kind];
        return proof ? { ...proof, kind } : null;
      })
      .filter((s): s is DatedStory & { kind: StoryKind } => s !== null);
    if (stories.length) base.stories = stories;
    return base;
  }
  // A takes the first passing trend, B the second: the big swing before the new style.
  const trend = passingTrends[slot === 'A' ? 0 : 1];
  if (trend) {
    base.buzz = trend.buzz;
    base.title = trend.label.trim();
  }
  return base;
}

export interface PlanReview {
  problems: string[];
  toWrite: string[];
  ready: boolean;
}

/**
 * Judge a set of Shorts against the contract and against what is still blank. Separate from building
 * because the plan is edited after it is built: a human writes the titles, the closing lines and the
 * charts, and the same judgement has to run again on what they wrote. Without this, ready could never
 * become true, since the builder never writes copy.
 */
export function reviewShorts(
  shorts: readonly PlannedShort[],
  clips: readonly ClipMark[] = [],
  news?: { classDate: string; priors?: readonly PriorRoundup[] },
): PlanReview {
  const problems = checkShortMix(shorts);
  // The second half of the news rule, on the stories C actually carries. buzzRules dated the proof
  // video; this dates the story and rejects a beat the previous roundup already ran.
  if (news) {
    const c = shorts.find((s) => s.slot === 'C');
    problems.push(...checkNewsFreshness((c?.stories ?? []) as DatedStory[], { classDate: news.classDate, priors: news.priors }));
  }
  const toWrite: string[] = [];
  for (const s of shorts) {
    const missing = missingCopy(s);
    if (missing.length) toWrite.push(`${s.slot} needs ${missing.join(', ')}`);
  }
  if (!clips.length) toWrite.push('no moments were tapped in class, so there are no clip timecodes');
  return { problems, toWrite, ready: problems.length === 0 && toWrite.length === 0 };
}

/** Re-judge a plan after its copy was edited, keeping everything else as it was. */
export function reviewPlan(plan: ContentPlan): ContentPlan {
  return { ...plan, ...reviewShorts(plan.shorts, plan.clips, { classDate: plan.airDate, priors: plan.priors }) };
}

export function buildContentPlan(input: ContentPlanInput): ContentPlan {
  const passingTrends = (input.trends ?? []).filter((t) => t.buzz.pass);
  const shorts = SLOTS.map((slot) => buildShort(slot, input, passingTrends));
  const clips = [...(input.clips ?? [])];
  const priors = [...(input.priors ?? [])];

  return {
    sessionId: input.sessionId,
    airDate: input.airDate,
    classTopic: input.classTopic,
    shorts,
    clips,
    priors,
    ...reviewShorts(shorts, clips, { classDate: input.airDate, priors }),
    builtAt: (input.now ?? new Date()).toISOString(),
  };
}
