/**
 * materializeTasks — turn a published plan into the rows the portal renders.
 *
 * THE GAP THIS CLOSES: the orchestrator wrote plans to `build_plans` and
 * committed documents to GitHub, but never created `student_task_lists` /
 * `student_tasks` — the tables the Projects page actually reads. A student
 * could complete a build and see nothing change on screen, because the plan
 * lived only in a table nothing rendered.
 *
 * Releases become lists, stories become tasks, and each task carries its
 * assembled Claude Code prompt in `build` — which is the field the drawer's
 * "Copy prompt" reads.
 *
 * ONE transaction (FR-013): a partial materialization would leave a student
 * with half a plan and no way to tell. Idempotent on `(project_id, story_id)`,
 * so republishing updates in place and never duplicates or regresses a
 * completed task.
 */
import { Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import StudentTaskList from '../../models/StudentTaskList';
import StudentTask from '../../models/StudentTask';
import { BuildPlan, PlanStory } from './planContract';
import { buildStoryPrompt } from './buildStoryPrompt';
import { executionModeFor } from './taskExecutionMode';
import { Schedule } from './buildSchedule';
import { COMMAND_CENTER_STORY_ID } from './commandCenterStory';
import { commandCenterTaskColumns } from './commandCenterTaskColumns';
import { CONNECTED_DEMO_STORY_ID, connectedDemoTaskColumns } from './connectedDemoStory';
import { PRODUCT_DEMO_STORY_ID, productDemoTaskColumns } from './productDemoStory';
import { proposalReadinessTaskColumns, proposalChainHeadBlockedBy } from './proposalReadinessStories';

/**
 * One working day after `from`, skipping Saturday and Sunday.
 *
 * STORY-900 is due the day after STORY-000, which is due on `buildStart`. Sliding over a weekend
 * matters: a demo that falls due on a Saturday reads as already late by Monday morning, and the
 * overdue count on a student's board is the first thing they see.
 *
 * UTC throughout, like every other date computation in this pipeline, so the result does not
 * depend on the timezone of the machine that materialized the board.
 */
function nextWorkingDay(from: Date): Date {
  const d = new Date(from.getTime() + 86_400_000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d;
}

export interface MaterializeResult {
  lists: number;
  tasks: number;
  /** Tasks left alone because the student had already completed them. */
  preservedComplete: number;
}

/** Due dates are days. A publish at 14:32 is not half a day late. */
const startOfUtcDay = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/**
 * The due date actually written for a story — never earlier than the day that
 * story first appeared on the student's board.
 *
 * ── WHAT WENT WRONG ─────────────────────────────────────────────────────────
 *
 * `buildSchedule` spreads a release's stories evenly across that release's
 * slice of the build window, by their position in the plan. That is right for
 * a plan published once. It is wrong the moment a story is ADDED to a plan
 * that is already running, because the new story takes a position in the
 * sequence and is therefore dated by where it sits, not by when it arrived.
 * Add a story to r1 in week 9 and it is dated to week 5 — born overdue, with
 * a red date, before the student has read it.
 *
 * The same arithmetic moves the stories already there. Swati Raman added six
 * stories on 2026-09-30; eleven of her existing twenty-three then recomputed
 * EARLIER than the dates she had been working to, because the same window now
 * had to hold more work. Nobody had slipped, and several deadlines moved
 * toward her anyway.
 *
 * ── THE RULE ────────────────────────────────────────────────────────────────
 *
 * A due date may move later. It may not move earlier than the day the story
 * first appeared, and a story appearing today cannot already be overdue:
 *
 *   new story       max(computed, today)     — never born late
 *   existing story  max(computed, baseline)  — never pulled earlier than the
 *                                              date it was first given
 *
 * Because a new story's floored date becomes its own `due_baseline_on`, the
 * two collapse to one invariant: **`due_on >= due_baseline_on`, always.**
 *
 * This is deliberately one-directional. Taking on more work is allowed to push
 * the finish line out; it must not quietly pull anyone's existing deadlines in.
 * The cost is that a genuinely corrected cohort date cannot drag dates earlier
 * either — that is a backfill, and a backfill should be a decision somebody
 * makes on purpose rather than a side effect of a student adding a story.
 */
export function dueDateFloor(
  computed: Date | null,
  floor: Date | null | undefined,
): Date | null {
  if (!computed) return computed;
  if (!floor) return computed;
  const f = startOfUtcDay(new Date(floor));
  return computed.getTime() < f.getTime() ? f : computed;
}

/**
 * Release gating: every story in r(n) waits on the LAST story of r(n-1), so a
 * student sees later releases visibly locked until the previous one lands.
 * Computed here rather than trusted from the model, which does not reliably
 * emit `blocked_by`.
 */
function gateByRelease(plan: BuildPlan): Map<string, string[]> {
  const ordered = [...plan.releases].sort((a, b) => a.key.localeCompare(b.key));
  const keyStory = new Map<string, string>();
  for (const rel of ordered) {
    const inRel = plan.stories.filter((s) => s.release === rel.key);
    if (inRel.length) keyStory.set(rel.key, inRel[inRel.length - 1].id);
  }
  const gates = new Map<string, string[]>();
  ordered.forEach((rel, i) => {
    const prev = i > 0 ? keyStory.get(ordered[i - 1].key) : undefined;
    for (const s of plan.stories.filter((x) => x.release === rel.key)) {
      gates.set(s.id, prev ? [prev] : []);
    }
  });
  return gates;
}

export async function materializePlanAsTasks(
  projectId: string,
  enrollmentId: string,
  plan: BuildPlan,
  ctx: {
    repoUrl?: string | null;
    manifestPaths?: string[];
    /**
     * Real calendar dates for this cohort. Omitted, tasks materialize without
     * due dates exactly as before — a build must never fail because a cohort
     * has no start date on it.
     */
    schedule?: Schedule | null;
    /**
     * "Today", for the never-born-overdue floor. Injected so the rule is
     * reproducible in a test instead of depending on the day the suite runs.
     */
    now?: Date;
    /**
     * Materialize STORY-900, the Connected Demo, as a board row.
     *
     * OMITTED MEANS OFF, so every existing caller creates exactly the rows it creates today.
     */
    connectedDemo?: boolean;
    /** Whether STORY-950, the product demo, goes on the board. Omitted means no. */
    productDemo?: boolean;
    /**
     * Materialize the P1-P8 proposal ladder into the R1 (Proposal) release. Gov-only.
     *
     * OMITTED MEANS OFF, so every existing (student) caller creates exactly the rows it creates today.
     */
    proposalStories?: boolean;
    /** L13.4: the platform built these pages, so no STORY-000 row. OMITTED MEANS the row is made. */
    setupRetired?: boolean;
  } = {},
): Promise<MaterializeResult> {
  const ordered = [...plan.releases].sort((a, b) => a.key.localeCompare(b.key));
  const gates = gateByRelease(plan);
  const result: MaterializeResult = { lists: 0, tasks: 0, preservedComplete: 0 };
  const dueByStory = new Map<string, Date>(
    (ctx.schedule?.tasks ?? []).map((t) => [t.storyId, t.dueOn]),
  );
  const today = ctx.now ?? new Date();

  await sequelize.transaction(async (t: Transaction) => {
    let listPos = 0;
    for (const rel of ordered) {
      const [list] = await StudentTaskList.findOrCreate({
        where: { project_id: projectId, cluster: rel.key },
        defaults: {
          project_id: projectId,
          enrollment_id: enrollmentId,
          cluster: rel.key,
          title: `Release ${rel.key.replace(/^r/, '')} · ${rel.name}`,
          status: 'not_started',
          position: listPos,
        } as any,
        transaction: t,
      });
      await list.update(
        { title: `Release ${rel.key.replace(/^r/, '')} · ${rel.name}`, position: listPos },
        { transaction: t },
      );
      listPos += 1;
      result.lists += 1;

      const inRel = plan.stories.filter((s) => s.release === rel.key);
      let taskPos = 0;

      // STORY-000 — the Command Center, first task of the first release, before
      // any of the student's own stories. Injected here rather than generated
      // so it is identical in shape across the cohort (it is taught and demoed
      // as one thing) and cannot be renamed or merged away by the decomposer.
      // It stays out of the plan and the traceability gate on purpose: it
      // fulfils no requirement of the student's system because it is not part
      // of that system — it is the window onto it.
      if (rel.key === ordered[0].key && ctx.setupRetired !== true) {
        // `build` and `acceptance` come from ONE call, not two expressions that
        // happen to read the same constants. A backfill that rewrote the prompt
        // and left the criteria three versions behind put 19 of 20 live builds
        // into exactly that state — see commandCenterTaskColumns.ts. Keeping
        // both writers constructing from this object is what makes the two
        // columns physically inseparable.
        const cc = commandCenterTaskColumns(plan, ctx.schedule ?? null, { projectId });
        const ccAttrs = {
          project_id: projectId, task_list_id: list.id, story_id: cc.story_id,
          title: cc.title, description: cc.title,
          narrative: cc.narrative,
          status: 'not_started', position: taskPos, release_key: rel.key,
          acceptance: cc.acceptance, fulfills: [],
          build: cc.build,
          blocked_by: null,
          // Day one. It is the thing they run at the start of the first class.
          due_on: ctx.schedule?.buildStart ?? null,
        };
        taskPos += 1;
        const [ccRow, ccCreated] = await StudentTask.findOrCreate({
          where: { project_id: projectId, story_id: COMMAND_CENTER_STORY_ID },
          defaults: { ...ccAttrs, due_baseline_on: ccAttrs.due_on } as any,
          transaction: t,
        });
        if (!ccCreated) {
          const keepComplete = ccRow.status === 'complete';
          if (keepComplete) result.preservedComplete += 1;
          await ccRow.update(
            { ...ccAttrs, status: keepComplete ? 'complete' : ccRow.status } as any,
            { transaction: t },
          );
        }
        result.tasks += 1;
      }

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
      if (rel.key === ordered[0].key && ctx.connectedDemo === true) {
        const demo = connectedDemoTaskColumns(plan);
        const demoAttrs = {
          project_id: projectId, task_list_id: list.id, story_id: demo.story_id,
          title: demo.title, description: demo.title,
          narrative: demo.narrative,
          status: 'not_started', position: taskPos, release_key: rel.key,
          acceptance: demo.acceptance, fulfills: [],
          build: demo.build,
          blocked_by: ctx.setupRetired === true ? null : [COMMAND_CENTER_STORY_ID],
          // One working day after the Command Center, which is due on buildStart. Null when
          // there is no schedule, exactly as every other row behaves without one.
          due_on: ctx.schedule?.buildStart ? nextWorkingDay(ctx.schedule.buildStart) : null,
        };
        taskPos += 1;
        const [demoRow, demoCreated] = await StudentTask.findOrCreate({
          where: { project_id: projectId, story_id: CONNECTED_DEMO_STORY_ID },
          defaults: { ...demoAttrs, due_baseline_on: demoAttrs.due_on } as any,
          transaction: t,
        });
        if (!demoCreated) {
          // The same keep-complete rule. A re-materialize must never un-finish work somebody
          // has already done and been credited for.
          const keepComplete = demoRow.status === 'complete';
          if (keepComplete) result.preservedComplete += 1;
          await demoRow.update(
            { ...demoAttrs, status: keepComplete ? 'complete' : demoRow.status } as any,
            { transaction: t },
          );
        }
        result.tasks += 1;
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
      if (rel.key === ordered[0].key && ctx.productDemo === true) {
        const pd = productDemoTaskColumns(plan);
        const pdBlockedBy = ctx.setupRetired === true
          ? null
          : (ctx.connectedDemo === true
            ? [COMMAND_CENTER_STORY_ID, CONNECTED_DEMO_STORY_ID]
            : [COMMAND_CENTER_STORY_ID]);
        const pdAttrs = {
          project_id: projectId, task_list_id: list.id, story_id: pd.story_id,
          title: pd.title, description: pd.title,
          narrative: pd.narrative,
          status: 'not_started', position: taskPos, release_key: rel.key,
          acceptance: pd.acceptance, fulfills: [],
          build: pd.build,
          blocked_by: pdBlockedBy,
          // Two working days after the Command Center: one for the connected demo, one for this.
          // Null without a schedule, exactly as every other row behaves.
          due_on: ctx.schedule?.buildStart
            ? nextWorkingDay(nextWorkingDay(ctx.schedule.buildStart))
            : null,
        };
        taskPos += 1;
        const [pdRow, pdCreated] = await StudentTask.findOrCreate({
          where: { project_id: projectId, story_id: PRODUCT_DEMO_STORY_ID },
          defaults: { ...pdAttrs, due_baseline_on: pdAttrs.due_on } as any,
          transaction: t,
        });
        if (!pdCreated) {
          // The same keep-complete rule. A re-materialize must never un-finish work somebody has
          // already done and been credited for.
          const keepComplete = pdRow.status === 'complete';
          if (keepComplete) result.preservedComplete += 1;
          await pdRow.update(
            { ...pdAttrs, status: keepComplete ? 'complete' : pdRow.status } as any,
            { transaction: t },
          );
        }
        result.tasks += 1;
      }

      // M3: the P1-P8 proposal ladder fills R1 (the Proposal release, the second release of the gov
      // ladder). Injected like STORY-000/900, gov-only via ctx.proposalStories, chained
      // P1 -> P2 -> ... -> P8 by blocked_by set here; P1 gates on the last R0 Foundation row so R1 stays
      // locked until Foundation lands. Only the gov path sets the flag, and govReleaseLadder guarantees
      // ordered = [r0, r1, r2], so ordered[1] is the (empty) Proposal release.
      if (ctx.proposalStories === true && ordered.length > 1 && rel.key === ordered[1].key) {
        const proposalCols = proposalReadinessTaskColumns(plan);
        let prevProposalId: string | null = null;
        for (const pc of proposalCols) {
          const pAttrs = {
            project_id: projectId, task_list_id: list.id, story_id: pc.story_id,
            title: pc.title, description: pc.title, narrative: pc.narrative,
            status: 'not_started', position: taskPos, release_key: rel.key,
            acceptance: pc.acceptance, fulfills: [],
            build: pc.build,
            blocked_by: prevProposalId ? [prevProposalId] : proposalChainHeadBlockedBy(ctx.connectedDemo === true),
            due_on: null,
          };
          taskPos += 1;
          const [pRow, pCreated] = await StudentTask.findOrCreate({
            where: { project_id: projectId, story_id: pc.story_id },
            defaults: { ...pAttrs, due_baseline_on: pAttrs.due_on } as any,
            transaction: t,
          });
          if (!pCreated) {
            // Same keep-complete rule as every other injected row: a re-materialize never un-finishes work.
            const keepComplete = pRow.status === 'complete';
            if (keepComplete) result.preservedComplete += 1;
            await pRow.update(
              { ...pAttrs, status: keepComplete ? 'complete' : pRow.status } as any,
              { transaction: t },
            );
          }
          result.tasks += 1;
          prevProposalId = pc.story_id;
        }
      }

      for (const story of inRel) {
        const computedDue = dueByStory.get(story.id) ?? null;
        // A story seen for the first time cannot already be overdue. See
        // `dueDateFloor`: this floored value becomes its own baseline below,
        // so the invariant `due_on >= due_baseline_on` holds from row one.
        const attrs = taskAttrs(projectId, list.id, story, plan, gates.get(story.id) ?? [], taskPos, ctx,
          dueDateFloor(computedDue, today));
        taskPos += 1;

        const [row, created] = await StudentTask.findOrCreate({
          where: { project_id: projectId, story_id: story.id },
          // The baseline is written ONCE, at first publish, and never appears
          // in the update below. A plan that silently rewrites its own original
          // deadlines hides exactly the lesson a slipping project should teach.
          defaults: { ...attrs, due_baseline_on: attrs.due_on } as any,
          transaction: t,
        });
        if (!created) {
          // Republishing must never un-complete work a student has already done.
          const keepComplete = row.status === 'complete';
          if (keepComplete) result.preservedComplete += 1;
          // ...nor quietly pull a deadline they were already working to
          // earlier, which is what adding a story to a full window does to
          // every story around it.
          await row.update(
            {
              ...attrs,
              due_on: dueDateFloor(computedDue, (row as any).due_baseline_on ?? null),
              status: keepComplete ? 'complete' : row.status,
            } as any,
            { transaction: t },
          );
        }
        result.tasks += 1;
      }
    }

    // Demo prep is real, dated work. A plan that ends at the last build story
    // pretends that preparing to present costs nothing, and students discover
    // otherwise in the last week.
    const prep = ctx.schedule?.prep ?? [];
    if (prep.length) {
      const [prepList] = await StudentTaskList.findOrCreate({
        where: { project_id: projectId, cluster: 'prep' },
        defaults: {
          project_id: projectId, enrollment_id: enrollmentId, cluster: 'prep',
          title: 'Demo prep · the dedicated week', status: 'not_started', position: listPos,
        } as any,
        transaction: t,
      });
      await prepList.update({ position: listPos }, { transaction: t });
      result.lists += 1;

      for (let i = 0; i < prep.length; i++) {
        const p = prep[i];
        const attrs = {
          project_id: projectId, task_list_id: prepList.id, story_id: p.key,
          title: p.title, description: p.title, narrative: p.title,
          status: 'not_started', position: i, release_key: 'prep',
          acceptance: [], fulfills: [], build: prepPrompt(plan, p.title),
          blocked_by: null, due_on: p.dueOn,
        };
        const [row, created] = await StudentTask.findOrCreate({
          where: { project_id: projectId, story_id: p.key },
          defaults: { ...attrs, due_baseline_on: p.dueOn } as any,
          transaction: t,
        });
        if (!created) {
          const keepComplete = row.status === 'complete';
          if (keepComplete) result.preservedComplete += 1;
          await row.update({ ...attrs, status: keepComplete ? 'complete' : row.status } as any, { transaction: t });
        }
        result.tasks += 1;
      }
    }
  });

  return result;
}

/** Prep tasks are human work, not a Claude Code prompt — say so plainly. */
function prepPrompt(plan: BuildPlan, title: string): string {
  return [
    `${title}`,
    '',
    `This one is you, not Claude Code. You are preparing to present ${plan.project_name}.`,
    '',
    'Keep the story short: the problem, the one moment that lands, and the guardrail that',
    'makes it trustworthy. Show the thing working before you explain how it works.',
  ].join('\n');
}

function taskAttrs(
  projectId: string,
  listId: string,
  story: PlanStory,
  plan: BuildPlan,
  blockedBy: string[],
  position: number,
  ctx: { repoUrl?: string | null; manifestPaths?: string[]; setupRetired?: boolean },
  dueOn: Date | null,
) {
  // The prompt is assembled here so it is stored WITH the task — the drawer's
  // "Copy prompt" reads `build` directly and must not need a round trip. If
  // assembly refuses (a path it would cite was never written), fall back to a
  // prompt with no repo context rather than storing nothing: a student with a
  // slightly thinner prompt is far better off than one with an empty button.
  let prompt: string;
  try {
    prompt = buildStoryPrompt(plan, story, { repoUrl: ctx.repoUrl, manifestPaths: ctx.manifestPaths, projectId, setupRetired: ctx.setupRetired });
  } catch {
    prompt = buildStoryPrompt(plan, story, { projectId, setupRetired: ctx.setupRetired });
  }

  return {
    project_id: projectId,
    task_list_id: listId,
    story_id: story.id,
    requirement_key: story.fulfills?.[0] ?? null,
    title: `${story.id} · ${story.title}`,
    description: story.narrative,
    narrative: story.narrative,
    status: 'not_started',
    position,
    owner_agent: story.owner_agent ?? null,
    // The agent's NAME is only half the answer; this is the other half, and the row had no way
    // to say it before. Null when the plan was never agent-scoped (see taskExecutionMode.ts).
    execution_mode: executionModeFor(plan, story),
    release_key: story.release,
    acceptance: story.acceptance ?? [],
    fulfills: story.fulfills ?? [],
    build: prompt,
    blocked_by: blockedBy.length ? blockedBy : null,
    due_on: dueOn,
  };
}
