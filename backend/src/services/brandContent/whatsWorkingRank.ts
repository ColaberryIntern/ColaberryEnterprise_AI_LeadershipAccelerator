import type { GridSlotSpec } from './slotGrid';
import type { PlanRank } from './planner';
import { sequelizePerformanceStore, type PerformanceStore } from './performanceStore';
import { sequelizeResultsStore, type ResultsStore } from './resultsStore';
import { evaluate, type EvalRows, type Evaluation } from './whatsWorking';
import { addDays, isoWeekday } from './zonedTime';

/**
 * Release 5 (W3): the planner's "what's working" order, and the switch that turns it on.
 *
 * SWITCH. BRAND_WHATS_WORKING_ENABLED, ON only when exactly 'true', read at call time (like flag.ts). OFF, the planner
 * gets no rank and plans exactly as before.
 *
 * WHICH WEEK. The planner scores W = the Monday of the latest week that has ended before its run date, so the Friday run
 * and the daily runs of one week rank the same way.
 *
 * WHAT RANKS. Only a (pillar, source) group that BEATS the brand gives a median to rank by. A trailing group is never
 * promoted above an untested or level one (the plan's literal order would put a trailing group first; Release 5 build
 * note, assumption 1). Everything else keeps today's order.
 */
export const WHATS_WORKING_FLAG = 'BRAND_WHATS_WORKING_ENABLED';
export const whatsWorkingEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env[WHATS_WORKING_FLAG] === 'true';

/** 1-based positions in the program's slot_grid order that explore (today: tue.pm, thu.pm, sat.pm). */
export const EXPLORE_POSITIONS = [4, 8, 12] as const;

export function exploreKeys(slots: readonly Pick<GridSlotSpec, 'day' | 'slot_key'>[]): string[] {
  return EXPLORE_POSITIONS.flatMap((n) => (slots[n - 1] ? [`${slots[n - 1].day}.${slots[n - 1].slot_key}`] : []));
}

/** The Monday of the latest week that ended before `today` (YYYY-MM-DD, Central). */
export const rankWeekFor = (today: string): string => addDays(today, -isoWeekday(today) - 7);

/** Pure: the planner's rank from one evaluation. */
export function rankFrom(e: Evaluation, slots: readonly Pick<GridSlotSpec, 'day' | 'slot_key'>[]): PlanRank {
  const groups = new Map(e.groups.filter((g) => g.dimension === 'pillar_source').map((g) => [g.value, g]));
  const group = (pillar: string, source: string) => groups.get(`${pillar}|${source}`);
  return {
    groupMedian: (pillar, source) => { const g = group(pillar, source); return g && g.verdict === 'beats' ? g.median : null; },
    windowCount: (pillar, source) => group(pillar, source)?.posts.n ?? 0,
    explore: new Set(exploreKeys(slots)),
  };
}

export interface RankStores { performance: PerformanceStore; results: ResultsStore }
export const defaultRankStores = (): RankStores => ({ performance: sequelizePerformanceStore, results: sequelizeResultsStore });

export async function readEvalRows(brandId: string, s: RankStores = defaultRankStores()): Promise<EvalRows> {
  const [published, clicks, signups, snapshots] = await Promise.all([
    s.performance.published(brandId), s.results.clicks(brandId), s.results.signups(brandId), s.performance.snapshots(brandId),
  ]);
  return { published, clicks, signups, snapshots };
}

/** The rank for one brand on `today`. Throws on a read failure; plannerJob logs it and plans with no rank. */
export async function buildRank(brandId: string, slots: readonly GridSlotSpec[], today: string, s: RankStores = defaultRankStores()): Promise<PlanRank> {
  return rankFrom(evaluate(await readEvalRows(brandId, s), rankWeekFor(today)), slots);
}
