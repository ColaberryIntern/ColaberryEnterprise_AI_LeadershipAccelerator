import { MAX_LIKE_OURS_QUERIES, runBuzzCheck, runStoryProof, type BuzzRequest, type StoryRequest } from '../shorts/buzzCheck';
import type { StoryProof } from '../shorts/buzzRules';
import { STORY_KINDS, type StoryKind } from '../shorts/shortMix';
import type { TrendCandidate } from './contentPlan';
import type { ApiGet } from '../demand/youtubeApi';

/**
 * Gather a content plan's research inputs by running the buzz rules, instead of being handed them.
 *
 * Until now the build route took finished BuzzVerdict and StoryProof objects in its request body, which
 * meant somebody had to run the checks by hand and paste the results in. runBuzzCheck and runStoryProof
 * have existed since WL6 and were called by nothing. This is the piece between them: a caller names the
 * trends and the stories, and the plan's inputs come back checked.
 *
 * Why each check is isolated: runStoryProof judges its whole list inside one try, so a throw on the
 * third story discards the first two. Here one failure costs one item. The cost of that choice is that
 * a partly failed run looks very like a run where nothing was buzzing, so `complete` says which it was
 * and `failures` says what could not be checked. A caller that ignores `complete` will eventually tell
 * Piyush nothing is trending on a day YouTube was simply over quota, which is the whole reason this
 * field is not optional.
 *
 * Quota: the YouTube key is shared, 10,000 units a day. One searchByViews is 101 units (a 100-unit
 * search plus a 1-unit stats read). A buzz check runs 1 + up to MAX_LIKE_OURS_QUERIES searches, a story
 * one. The COUNT caps are the quota guard, not a unit budget: MAX_TRENDS and MAX_STORY_ASKS bound the
 * worst case at WORST_CASE_UNITS, about a fifth of the day. A unit budget on top of them could never
 * fire, and a check that cannot fire is worse than none, because it reads as protection that is there.
 *
 * Failure modes handled: one check failing (recorded, the rest still run), an ask past the count caps
 * (refused before any call), a duplicate story kind (refused - last-wins would silently drop a story
 * that was researched), and an empty ask (reported, never a fabricated input). Not handled: a check
 * that passes against a video that is not really about the topic; that judgement is buzzRules'.
 */

/** One search is a 100-unit search plus a 1-unit stats read. */
export const UNITS_PER_SEARCH = 101;
export const MAX_TRENDS = 4;
/** One ask per story kind at most, so the cap is the number of kinds. */
export const MAX_STORY_ASKS = STORY_KINDS.length;
/**
 * The most an ask can cost, by construction: every trend at its joke-query cap, plus every story. This
 * is derived rather than chosen, so it moves with the caps instead of drifting away from them.
 */
export const WORST_CASE_UNITS = (MAX_TRENDS * (1 + MAX_LIKE_OURS_QUERIES) + MAX_STORY_ASKS) * UNITS_PER_SEARCH;

export interface TrendAsk extends BuzzRequest {}
export interface StoryAsk extends StoryRequest { kind: StoryKind }

export interface GatherAsk {
  trends?: readonly TrendAsk[];
  stories?: readonly StoryAsk[];
}

export interface GatherFailure {
  /** The trend topic or story label that could not be checked. */
  what: string;
  kind: 'trend' | 'story';
  errorClass: string;
}

export interface GatherOutcome {
  trends: TrendCandidate[];
  stories: Partial<Record<StoryKind, StoryProof>>;
  /** Quota actually spent, estimated from the searches that ran. */
  units: number;
  checked: number;
  failures: GatherFailure[];
  /**
   * Every check asked for returned a verdict. FALSE means at least one did not, so an absent trend or
   * story means "could not check", not "did not pass". Never read the lists without reading this.
   */
  complete: boolean;
}

/** PURE. What the ask will cost in quota units if every check runs. */
export function estimateUnits(ask: GatherAsk): number {
  const trendSearches = (ask.trends ?? []).reduce(
    (n, t) => n + 1 + Math.min(t.likeOursQueries.length, MAX_LIKE_OURS_QUERIES),
    0,
  );
  return (trendSearches + (ask.stories ?? []).length) * UNITS_PER_SEARCH;
}

/** PURE. Why the ask cannot be run, or null when it can. */
export function askProblem(ask: GatherAsk): string | null {
  const trends = ask.trends ?? [];
  const stories = ask.stories ?? [];
  if (!trends.length && !stories.length) return 'nothing to check: name at least one trend or one story';
  if (trends.length > MAX_TRENDS) return `too many trends: ${trends.length} asked for, ${MAX_TRENDS} is the most`;
  // The count cap is checked BEFORE the duplicate rule on purpose. There are only four kinds, so any
  // list longer than four must contain a duplicate, and the duplicate message would then be the only
  // one a long list could ever get - the cap would be unreachable, and an unreachable check reads as
  // protection that is not there. This order also gives the clearer answer for an oversized list.
  if (stories.length > MAX_STORY_ASKS) return `too many stories: ${stories.length} asked for, ${MAX_STORY_ASKS} is the most`;
  const kinds = stories.map((s) => s.kind);
  const duplicate = kinds.find((k, i) => kinds.indexOf(k) !== i);
  if (duplicate) return `two stories are both ${duplicate}: one story per kind, so neither is dropped`;
  return null;
}

const errorClassOf = (e: unknown): string => (e instanceof Error && e.name ? e.name : 'Unknown');

/**
 * Run the ask. Each check is awaited on its own so one failure costs one item, and the outcome says
 * plainly whether every check reported.
 */
export async function gatherPlanInputs(ask: GatherAsk, get?: ApiGet, now?: number): Promise<GatherOutcome> {
  const problem = askProblem(ask);
  if (problem) throw Object.assign(new Error(problem), { name: 'ValidationError' });

  const trends: TrendCandidate[] = [];
  const stories: Partial<Record<StoryKind, StoryProof>> = {};
  const failures: GatherFailure[] = [];
  let searches = 0;
  let checked = 0;

  for (const t of ask.trends ?? []) {
    const queries = Math.min(t.likeOursQueries.length, MAX_LIKE_OURS_QUERIES);
    try {
      const result = await runBuzzCheck(t, get, now);
      trends.push({ label: t.topic, buzz: result });
      searches += result.searches;
      checked += 1;
    } catch (e) {
      // The searches that did run still cost quota, so they are counted even though the check failed.
      searches += 1 + queries;
      failures.push({ what: t.topic, kind: 'trend', errorClass: errorClassOf(e) });
    }
  }

  for (const s of ask.stories ?? []) {
    try {
      // One at a time, deliberately: runStoryProof judges a whole list inside one try, so a list here
      // would lose the earlier stories to a later failure.
      const [proof] = await runStoryProof([{ label: s.label, query: s.query, names: s.names }], get, now);
      if (!proof) {
        failures.push({ what: s.label, kind: 'story', errorClass: 'ContractViolation' });
        searches += 1;
        continue;
      }
      stories[s.kind] = proof;
      searches += 1;
      checked += 1;
    } catch (e) {
      searches += 1;
      failures.push({ what: s.label, kind: 'story', errorClass: errorClassOf(e) });
    }
  }

  return { trends, stories, units: searches * UNITS_PER_SEARCH, checked, failures, complete: failures.length === 0 };
}
