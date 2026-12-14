/**
 * storyPoints — ONE answer to "what is a story on this build worth?"
 *
 * Shared by the verifier, which PAYS it (buildVerificationService), and by
 * every surface that SHOWS it before the work is done — the project tree the
 * Projects page renders from, and the Today tile. Ali, 2026-09-11: "the
 * projects should have points instead of the open button, just like the
 * Classroom." A number advertised on a tile has to be the number the student
 * is paid, so the two cannot be computed in two places.
 *
 * The rate is the capstone budget (`points_config` row `project_story_verified`,
 * `award_model = 'budget_per_build'`) split evenly across the stories the
 * verifier judges: the published plan's stories PLUS the Command Center
 * (STORY-000), which the plan deliberately never lists. Demo-prep tasks
 * (`PREP-n`) are not stories and are not paid from this budget; they are
 * priced at flat rates by prepPoints.ts and merged in taskPointsForProject.
 *
 * Fails closed: no published plan → null (nothing to show); budget unset →
 * `per_story` 0, which every consumer treats as "no badge". Never a guess.
 */
import { getPublishedPlan } from '../planStore';
import type { BuildPlan } from '../planContract';
import { COMMAND_CENTER_STORY_ID, COMMAND_CENTER_ACCEPTANCE } from '../commandCenterStory';
import { CONNECTED_DEMO_STORY_ID, CONNECTED_DEMO_ACCEPTANCE } from '../connectedDemoStory';
import { PRODUCT_DEMO_STORY_ID, PRODUCT_DEMO_ACCEPTANCE } from '../productDemoStory';
import { threeSurfaceAcceptance, SURFACE_BUILD_ORDER } from '../threeSurfaceStory';
import { threeSurfaceMaterializedFor } from '../threeSurfaceShape';
import {
  domainCommandCenterStoryId,
  COMMAND_CENTER_ACCEPTANCE as DOMAIN_COMMAND_CENTER_ACCEPTANCE,
} from '../../agentDomain/agentDomainCommandCenterStory';
import { domainKeyForProject } from '../../agentDomain/agentDomainCommandCenterForSync';
import { getBudgetPerUnitXp } from '../../progression/pointsConfigService';
import { connectedDemoMaterializedFor } from '../connectedDemoFlag';
import { productDemoMaterializedFor } from '../productDemoFlag';
import { setupStoriesRetiredFor } from '../setupStories';
import { prepPointsMap } from './prepPoints';
import type { PlanStorySpec } from './verifyDecision';

/** The points_config key of the per-build budget. */
export const STORY_XP_KEY = 'project_story_verified';

/**
 * What ONE three-surface STORY-000 is worth in budget units.
 *
 * DERIVED from the surface list rather than written as `3`, for the same reason
 * `commandCenterTaskColumns` produces both of its columns from one call: a fourth surface added
 * to `SURFACE_BUILD_ORDER` must re-price the story automatically, or the next person to extend
 * the list reintroduces the pay cut this constant exists to close. A literal would be correct
 * today and wrong silently.
 */
export const THREE_SURFACE_UNITS = SURFACE_BUILD_ORDER.length;

/**
 * How many budget units ONE spec is paid. Absent, zero, fractional and negative all mean one.
 *
 * Clamped rather than trusted: `units` crosses no schema boundary today, but it is on a type
 * three modules construct, and a 0 would divide the budget by a smaller count and overpay every
 * other story on the build while paying nothing for this one.
 */
export function specUnits(spec: Pick<PlanStorySpec, 'units'>): number {
  const n = Math.round(Number(spec.units));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/**
 * The denominator: total budget units across the stories the verifier judges.
 *
 * This is what `getBudgetPerUnitXp` must be divided by, NOT `specs.length`. The two were the same
 * number for every build that ever ran, which is exactly why substituting one for the other was
 * invisible until one story started carrying three surfaces.
 */
export function totalUnits(specs: ReadonlyArray<Pick<PlanStorySpec, 'units'>>): number {
  return specs.reduce((sum, s) => sum + specUnits(s), 0);
}

/**
 * What ONE story pays, given the per-unit rate. THE ONLY PLACE THE MULTIPLICATION HAPPENS.
 *
 * The show side (`storyPointsForProject`, read by the project tree and the Today tile) and the pay
 * side (`buildVerificationService`) both call this. That is the whole design: this file's header
 * states that a number advertised on a tile has to be the number the student is paid, and a
 * multiplication written out twice is the second definition that rule forbids.
 */
export function storyPayout(perUnit: number, spec: Pick<PlanStorySpec, 'units'>): number {
  return perUnit * specUnits(spec);
}

/**
 * The Command Center story id for ONE project — namespaced on an agent-domain
 * board, bare everywhere else.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 *
 * Quincy Ninying, 1 November 2026, from reading the code alone: "the verifier
 * adds plain STORY-000 (storyPoints.ts:46-48). It then finds no task with that
 * id and logs sbp_verification_task_missing. If so, no commit of mine can
 * verify it, however the id is written." He was right, and production agreed —
 * `sbp_verification_task_missing storyId="STORY-000"` on the platform project
 * at 15:00:05Z and on marketing at 16:08:35Z that day.
 *
 * The ten agent-domain boards carry only the NAMESPACED row
 * (`platform.STORY-000`). Measured across all ten: bare `STORY-000` rows = 0,
 * namespaced = 10. So appending the bare id asked the verifier to judge a story
 * that cannot exist, and the first task of the first release on every domain
 * board could be built, pushed and rendered but never verified — and therefore
 * never paid and never counted toward a milestone.
 *
 * This is the SAME contract gap AF3.9 closed in `renderDocs.ts` and
 * `sbpRoutes.ts`, one consumer further on. `COMMAND_CENTER_STORY_ID` has twelve
 * consumers; each one that compares against the bare constant is wrong for a
 * domain project, and the cure is to resolve the id from the project rather
 * than assume it.
 *
 * ── WHY IT RETURNS THE CRITERIA TOO, AND NOT JUST THE ID ────────────────────
 *
 * There are TWO constants named `COMMAND_CENTER_ACCEPTANCE`: the SBP's, with
 * five generic lines, and the agent-domain one, with six. Resolving the id
 * alone would have had the verifier judge `platform.STORY-000` against the
 * SBP's five — grading a builder on criteria they were never shown, which is
 * worse than the missing task it replaced, because it fails quietly.
 *
 * So the id and its criteria come from ONE call and travel together. This is
 * the rule `commandCenterTaskColumns.ts` already carries for the board row,
 * where splitting them put 19 of 20 live builds behind by three versions.
 *
 * Fails SOFT, deliberately: any failure returns the bare spec, which is exactly
 * today's behaviour. A verifier run must not die because a domain lookup did.
 */
export async function commandCenterSpecForProject(projectId: string): Promise<PlanStorySpec | null> {
  const bare: PlanStorySpec = {
    id: COMMAND_CENTER_STORY_ID,
    acceptance: [...COMMAND_CENTER_ACCEPTANCE],
  };
  if (!projectId) return bare;
  try {
    const domainKey = await domainKeyForProject(projectId);
    // L13.4: null when the platform built the Command Center, so there is no such story to judge.
    if (!domainKey) return (await setupStoriesRetiredFor(projectId)) ? null : bare;
    return {
      id: domainCommandCenterStoryId(domainKey),
      acceptance: [...DOMAIN_COMMAND_CENTER_ACCEPTANCE],
    };
  } catch (err) {
    const e = err as Error;
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      service: 'sbp-verification',
      event: 'command_center_spec_lookup_failed',
      outcome: 'partial',
      error_class: e?.constructor?.name ?? 'Error',
      context: { projectId, message: e?.message, fell_back_to: COMMAND_CENTER_STORY_ID },
    }));
    return bare;
  }
}

/**
 * The stories the verifier judges — the plan's, PLUS the Command Center.
 *
 * STORY-000 is deliberately kept out of `plan.stories` (it is scaffolding the
 * platform authors, not work the student planned). Its criteria come from
 * COMMAND_CENTER_ACCEPTANCE, the same constant materializeTasks writes onto the
 * task row, so the plan and the row cannot disagree about what it asks for.
 * Deduped defensively: if a plan ever carries a STORY-000 of its own, the plan
 * wins, because the plan is the authority on every story it actually contains.
 *
 * `commandCenter` is the story to append, and it defaults to the bare SBP one
 * so this stays pure, synchronous and callable from a test with no database.
 * Callers that know their project resolve it first with
 * `commandCenterSpecForProject` — see the note on that function for what went
 * wrong when they did not.
 */
export function planStorySpecs(
  plan: Pick<BuildPlan, 'stories'>,
  commandCenter: PlanStorySpec | null = {
    id: COMMAND_CENTER_STORY_ID,
    acceptance: [...COMMAND_CENTER_ACCEPTANCE],
  },
  /**
   * Append STORY-900's spec too. OMITTED MEANS OFF, so every existing caller judges exactly the
   * stories it judges today.
   *
   * Without this the Connected Demo task can be materialized, built and pushed, and then never
   * verified and never paid: the verifier only grades stories it has a spec for. That is
   * precisely the gap AF3.9 hit for domain Command Centers, and it is being closed in the same
   * change that creates the opportunity for it rather than after somebody loses a week's credit.
   */
  connectedDemo = false,
  /**
   * Whether STORY-950 is on this build. Added for the same reason `connectedDemo` was: a task
   * that can be materialized, built and pushed but never graded is a week of a student's credit
   * that nothing pays. Defaults false, so every existing caller grades exactly what it grades
   * today.
   */
  productDemo = false,
  /**
   * STORY-000 is ONE story covering all three surfaces.
   *
   * This does TWO things, and both are required for the show side and the pay side to agree:
   * it suppresses the STORY-900 and STORY-950 appends, and it replaces STORY-000's criteria
   * with the composed 19. Doing only the first would grade one story against five criteria
   * while the student's board row listed nineteen — `submitted 5/19` against fourteen boxes
   * their checklist DOES show, which is the #1490 defect with the numbers reversed.
   *
   * A caller that passed a BUILD-SPECIFIC `commandCenter` spec keeps it, exactly as the
   * progress seed keeps an override: that spec is a statement about that build, and silently
   * replacing it would put the checklist and the verifier back out of step.
   *
   * Defaults false, so every existing caller grades exactly what it grades today.
   */
  threeSurfaces = false,
): PlanStorySpec[] {
  const planSpecs: PlanStorySpec[] = (plan.stories ?? []).map((s) => ({
    id: s.id,
    acceptance: Array.isArray(s.acceptance) ? s.acceptance.map(String) : [],
  }));
  /*
   * Is this the UNRESOLVED default spec, or one a caller resolved for a specific build?
   * Compared by content, not by reference: the default is constructed fresh in the parameter
   * list on every call, so `===` against the constant would always be false.
   */
  const isDefaultSpec = (spec: PlanStorySpec): boolean =>
    spec.id === COMMAND_CENTER_STORY_ID
    && spec.acceptance.length === COMMAND_CENTER_ACCEPTANCE.length
    && spec.acceptance.every((line, i) => line === COMMAND_CENTER_ACCEPTANCE[i]);

  const surfaceSpec = commandCenter !== null && threeSurfaces && isDefaultSpec(commandCenter)
    ? { id: commandCenter.id, acceptance: threeSurfaceAcceptance(), units: THREE_SURFACE_UNITS }
    : commandCenter;

  const withCommandCenter = surfaceSpec === null || planSpecs.some((s) => s.id === surfaceSpec.id)
    ? planSpecs
    : [...planSpecs, {
      id: surfaceSpec.id,
      acceptance: [...surfaceSpec.acceptance],
      /*
       * The units travel with the criteria, out of the same branch, and that pairing is
       * load-bearing. Composing the nineteen criteria without raising the units is the pay cut;
       * raising the units without composing the criteria would pay three surfaces' credit for
       * one surface's work. Either half alone is a worse defect than the one being fixed, so
       * neither can be written without the other.
       */
      units: specUnits(surfaceSpec),
    }];

  // The same defensive dedup in both steps: a plan carrying its own copy of either story is the
  // authority on it. Written as two guarded appends rather than an early return, so that turning
  // the connected demo off does not silently take the product demo with it.
  const withConnectedDemo = !connectedDemo || threeSurfaces || withCommandCenter.some((s) => s.id === CONNECTED_DEMO_STORY_ID)
    ? withCommandCenter
    : [...withCommandCenter, {
      id: CONNECTED_DEMO_STORY_ID,
      acceptance: [...CONNECTED_DEMO_ACCEPTANCE],
    }];

  return !productDemo || threeSurfaces || withConnectedDemo.some((s) => s.id === PRODUCT_DEMO_STORY_ID)
    ? withConnectedDemo
    : [...withConnectedDemo, {
      id: PRODUCT_DEMO_STORY_ID,
      acceptance: [...PRODUCT_DEMO_ACCEPTANCE],
    }];
}

export interface StoryPoints {
  /**
   * What ONE BUDGET UNIT pays. 0 when the budget is unset.
   *
   * Renamed from `per_story`, and the rename is the fix rather than tidying. While every story was
   * worth one unit the two names described the same number, so a caller reading `per_story` and
   * showing it as the price of a story was right by coincidence. Once STORY-000 carries three
   * surfaces it is wrong, and a name that still said `per_story` would have kept it wrong while
   * reading correctly. Nothing outside this file should multiply it — read `points_by_story`.
   */
  per_unit: number;
  /**
   * `story_id → what THAT story pays`. The only thing any consumer needs.
   *
   * Built here, from `storyPayout`, so a consumer cannot arrive at a different number by
   * multiplying for itself. Empty when the budget is unset, which every consumer already treats
   * as "no badge".
   */
  points_by_story: Map<string, number>;
  /** The story ids that are paid — nothing outside this set earns. */
  story_ids: Set<string>;
  stories_in_plan: number;
  /** The denominator the budget was divided by. Differs from `stories_in_plan` only under the three-surface shape. */
  units_total: number;
}

/**
 * The current rate for a project, or null when it has no published plan yet.
 *
 * ── WHY STORY-900 IS RESOLVED HERE TOO, AND WHAT IT COST TO MISS IT ─────────
 *
 * This function is the SHOW side; `buildVerificationService` is the PAY side. The header of this
 * file states the rule they both exist to keep: "A number advertised on a tile has to be the
 * number the student is paid, so the two cannot be computed in two places."
 *
 * The first version of the Connected Demo wiring resolved the board row in the verifier and in
 * the milestone count and left this one alone. An independent verifier worked out the
 * consequence, which is arithmetic and not a style point: `getBudgetPerUnitXp` divides the build
 * budget by `specs.length`, so for a build carrying STORY-900 the verifier would pay
 * `budget / (N + 1)` while the project tree and the Today tile advertised `budget / N` for every
 * story on that build. On a 600-point budget with four plan stories plus STORY-000 the tile said
 * 120 and the student was paid 100. STORY-900 itself was absent from `story_ids`, so it showed no
 * price at all while being paid one.
 *
 * Dormant only while no board carries the row, which is exactly the argument for fixing it in the
 * change that turns the flag on rather than after somebody is short-changed.
 *
 * ── AND THEN THE SAME ARITHMETIC WAS MISSED AGAIN, ONE SHAPE LATER ──────────
 *
 * The paragraph above was in this file, unchanged, while STORY-000 was folded into one story
 * covering three surfaces — and the change was made without applying it. `getBudgetPerUnitXp`
 * was still handed `specs.length`, so on the measured production median (an 800-point budget and
 * 14 plan stories) one row carrying three surfaces paid 53 where the three rows paid 141. Nobody
 * was short-changed only because the rollout flag was never turned on.
 *
 * The denominator is now `totalUnits(specs)` and the payout is `storyPayout`, which is the
 * narrower statement of the same rule: the budget is split across the WORK the verifier judges,
 * not across the number of rows that work is filed under. Reading `specs.length` as the
 * denominator was correct for every build that has ever run and became wrong the moment one row
 * stopped meaning one unit, which is precisely the kind of substitution a comment cannot catch.
 */
export async function storyPointsForProject(projectId: string): Promise<StoryPoints | null> {
  const stored = await getPublishedPlan(projectId);
  if (!stored) return null;
  const commandCenter = await commandCenterSpecForProject(projectId);
  const specs = planStorySpecs(
    stored.plan,
    commandCenter,
    await connectedDemoMaterializedFor(projectId),
    /*
     * STORY-950, resolved rather than assumed, for the reason the paragraph above gives for
     * STORY-900 — and because reaching the fifth argument meant writing the fourth. The honest
     * options were a resolver that already exists and is already tested, or a hardcoded `false`
     * asserting something about a build this function has not asked about. A constant here would
     * also leave this call and the verifier's disagreeing the moment either one changed, which is
     * the whole failure mode. Zero STORY-950 rows exist today, so this changes no live price.
     */
    await productDemoMaterializedFor(projectId),
    /*
     * Resolved from the BOARD ROW, not from the env flag, and the id is the resolved one so a
     * domain board is asked about the row it actually carries. See `threeSurfaceShape`: reading
     * the flag here would stop pricing the composed shape the moment the rollout narrowed, while
     * the row — and the student's checklist — still described all three surfaces.
     */
    await threeSurfaceMaterializedFor(projectId, commandCenter?.id ?? null),
  );
  const units = totalUnits(specs);
  const award = await getBudgetPerUnitXp(STORY_XP_KEY, units);
  return {
    per_unit: award.per_unit,
    points_by_story: new Map(
      award.per_unit > 0 ? specs.map((s) => [s.id, storyPayout(award.per_unit, s)] as const) : [],
    ),
    story_ids: new Set(specs.map((s) => s.id)),
    stories_in_plan: specs.length,
    units_total: units,
  };
}

/**
 * `story_id → points` for the tree mapper: only paid stories, only when the rate is positive.
 *
 * A pass-through now rather than a second computation. It used to stamp `per_story` onto every id
 * in `story_ids`, which was the right answer only while every story was worth one unit — a
 * three-surface STORY-000 would have been shown at a third of what it pays. The map is built once,
 * in `storyPointsForProject`, from `storyPayout`. Kept as a function because two callers and
 * several tests construct a `StoryPoints` by hand, and a null-safe accessor is the thing they want.
 */
export function pointsByStoryId(sp: StoryPoints | null): Map<string, number> {
  if (!sp || sp.per_unit <= 0) return new Map<string, number>();
  return new Map(sp.points_by_story);
}

/**
 * Every priced task on a build — stories from the budget, demo-prep tasks at
 * their flat rates (prepPoints.ts). THE entry point for anything that shows a
 * price on a task: the project tree and the Today tile both read this, so a
 * task cannot be priced on one screen and unpriced on another.
 *
 * Prep prices do not depend on the plan, so a build with no published plan
 * still prices its prep tasks; a build with no prep tasks simply has no
 * matching ids. Either half failing closed leaves the other intact.
 */
export async function taskPointsForProject(projectId: string): Promise<Map<string, number>> {
  // Settled, not raced: with Promise.all a second rejection is unhandled once
  // the first has already thrown, and "either half failing leaves the other
  // intact" would be a comment, not a behaviour.
  const [stories, prep] = await Promise.allSettled([
    storyPointsForProject(projectId).then(pointsByStoryId),
    prepPointsMap(),
  ]);
  const out = stories.status === 'fulfilled' ? stories.value : new Map<string, number>();
  if (prep.status === 'fulfilled') for (const [id, pts] of prep.value) out.set(id, pts);
  return out;
}
