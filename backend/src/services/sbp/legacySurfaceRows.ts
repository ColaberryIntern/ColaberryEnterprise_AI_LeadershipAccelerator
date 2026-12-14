/**
 * STORY-900 and STORY-950 as their own board rows.
 *
 * ── WHY THESE TWO LEFT materializeTasks.ts ──────────────────────────────────
 *
 * That file reached 530 lines against a 500-line hard ceiling, and CLAUDE.md
 * requires the next change to split it before new code goes in. I put it over
 * that line myself when PR #4852 added the STORY-950 block, so this is
 * undoing a breach rather than discovering one.
 *
 * These two are the right piece to lift because they now share a property
 * nothing else in that file has: a three-surface build does not create them.
 * STORY-000 stays inline because every build has one.
 *
 * ── WHAT IS DELIBERATELY NOT DONE HERE ──────────────────────────────────────
 *
 * Existing rows are not touched when the three-surface shape is on. 10
 * projects carry a STORY-900 row today and 4 of them are complete; this
 * function simply never visits them again. No update, no delete, no migration
 * - a student does not lose finished work because the shape of NEW builds
 * changed.
 *
 * The code below is the same code that ran inside materializeTasks, moved
 * rather than rewritten, with four outer-scope references turned into
 * parameters (`rel.key` became `releaseKey`/`isFirstRelease`, `list.id` became
 * `listId`, `t` became `transaction`) and the two accumulators returned
 * instead of mutated in place. Keeping it a move and not a rewrite is what
 * lets one test assert the old and new paths write identical rows.
 */
import type { Transaction } from 'sequelize';
import StudentTask from '../../models/StudentTask';
import type { BuildPlan } from './planContract';
import type { Schedule } from './buildSchedule';
import { COMMAND_CENTER_STORY_ID } from './commandCenterStory';
import { CONNECTED_DEMO_STORY_ID, connectedDemoTaskColumns } from './connectedDemoStory';
import { PRODUCT_DEMO_STORY_ID, productDemoTaskColumns } from './productDemoStory';
import { nextWorkingDay } from './nextWorkingDay';

/** What the caller must hand over, because the block used to read it from scope. */
export interface LegacySurfaceRowArgs {
  plan: BuildPlan;
  ctx: {
    schedule?: Schedule | null;
    connectedDemo?: boolean;
    productDemo?: boolean;
    threeSurfaces?: boolean;
    setupRetired?: boolean;
  };
  projectId: string;
  listId: number | string;
  transaction: Transaction;
  /** Where STORY-000 left the position counter. */
  startPos: number;
  /** These rows belong to the first release only, as they always have. */
  isFirstRelease: boolean;
  releaseKey: string;
}

export interface LegacySurfaceRowResult {
  /** Rows created or refreshed, added to the caller's own count. */
  tasks: number;
  /** Rows whose `complete` status was preserved through a re-materialize. */
  preservedComplete: number;
  /** The position counter, moved on by however many rows were written. */
  nextPos: number;
}

export async function materializeLegacySurfaceRows(
  args: LegacySurfaceRowArgs,
): Promise<LegacySurfaceRowResult> {
  const {
    plan, ctx, projectId, listId, transaction, startPos, isFirstRelease, releaseKey,
  } = args;
  const out: LegacySurfaceRowResult = { tasks: 0, preservedComplete: 0, nextPos: startPos };
  let pos = startPos;

  /*
   * STORY-900, the Connected Demo. Same release, immediately after STORY-000.
   *
   * `blocked_by: [COMMAND_CENTER_STORY_ID]` is the dependency made visible on the board,
   * not just described in a prompt. The demo's sample data takes its shape from
   * `command-center/data-model.json`, which STORY-000 authors; a student who starts here
   * first has nothing to build against and the platform-side generator refuses for the
   * same reason.
   *
   * `build` and `acceptance` come from ONE call, for the reason spelled out above the
   * Command Center row: splitting them is what put 19 of 20 live builds three versions
   * behind on their criteria.
   */
  if (isFirstRelease && ctx.connectedDemo === true
    && ctx.threeSurfaces !== true) {
    const demo = connectedDemoTaskColumns(plan);
    const demoAttrs = {
      project_id: projectId, task_list_id: listId, story_id: demo.story_id,
      title: demo.title, description: demo.title,
      narrative: demo.narrative,
      status: 'not_started', position: pos, release_key: releaseKey,
      acceptance: demo.acceptance, fulfills: [],
      build: demo.build,
      blocked_by: ctx.setupRetired === true ? null : [COMMAND_CENTER_STORY_ID],
      // One working day after the Command Center, which is due on buildStart. Null when
      // there is no schedule, exactly as every other row behaves without one.
      due_on: ctx.schedule?.buildStart ? nextWorkingDay(ctx.schedule.buildStart) : null,
    };
    pos += 1;
    const [demoRow, demoCreated] = await StudentTask.findOrCreate({
      where: { project_id: projectId, story_id: CONNECTED_DEMO_STORY_ID },
      defaults: { ...demoAttrs, due_baseline_on: demoAttrs.due_on } as any,
      transaction,
    });
    if (!demoCreated) {
      // The same keep-complete rule. A re-materialize must never un-finish work somebody
      // has already done and been credited for.
      const keepComplete = demoRow.status === 'complete';
      if (keepComplete) out.preservedComplete += 1;
      await demoRow.update(
        { ...demoAttrs, status: keepComplete ? 'complete' : demoRow.status } as any,
        { transaction },
      );
    }
    out.tasks += 1;
  }

  /*
   * STORY-950, the product demo, third of the three surfaces and last of them on the board.
   *
   * `blocked_by` names BOTH of the others, because this presentation links to them: a
   * student who writes it first has nothing to link to and ends up pasting the Command
   * Center's content into it, which is the duplication the three-surface split exists to
   * prevent. When the connected demo is off for this build, the Command Center alone is the
   * dependency; when setup is retired the platform made both, so nothing blocks.
   *
   * `build` and `acceptance` come from ONE call, the rule the two rows above follow.
   */
  if (isFirstRelease && ctx.productDemo === true
    && ctx.threeSurfaces !== true) {
    const pd = productDemoTaskColumns(plan);
    const pdBlockedBy = ctx.setupRetired === true
      ? null
      : (ctx.connectedDemo === true
        ? [COMMAND_CENTER_STORY_ID, CONNECTED_DEMO_STORY_ID]
        : [COMMAND_CENTER_STORY_ID]);
    const pdAttrs = {
      project_id: projectId, task_list_id: listId, story_id: pd.story_id,
      title: pd.title, description: pd.title,
      narrative: pd.narrative,
      status: 'not_started', position: pos, release_key: releaseKey,
      acceptance: pd.acceptance, fulfills: [],
      build: pd.build,
      blocked_by: pdBlockedBy,
      // Two working days after the Command Center: one for the connected demo, one for this.
      // Null without a schedule, exactly as every other row behaves.
      due_on: ctx.schedule?.buildStart
        ? nextWorkingDay(nextWorkingDay(ctx.schedule.buildStart))
        : null,
    };
    pos += 1;
    const [pdRow, pdCreated] = await StudentTask.findOrCreate({
      where: { project_id: projectId, story_id: PRODUCT_DEMO_STORY_ID },
      defaults: { ...pdAttrs, due_baseline_on: pdAttrs.due_on } as any,
      transaction,
    });
    if (!pdCreated) {
      // The same keep-complete rule. A re-materialize must never un-finish work somebody has
      // already done and been credited for.
      const keepComplete = pdRow.status === 'complete';
      if (keepComplete) out.preservedComplete += 1;
      await pdRow.update(
        { ...pdAttrs, status: keepComplete ? 'complete' : pdRow.status } as any,
        { transaction },
      );
    }
    out.tasks += 1;
  }
  out.nextPos = pos;
  return out;
}
