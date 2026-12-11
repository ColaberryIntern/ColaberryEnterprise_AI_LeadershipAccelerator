/**
 * buildVerificationService — the completion-verification loop, end to end.
 *
 *   published plan  +  .colaberry/progress.json  +  repo commits
 *        │                     │                        │
 *        └──────────── decideBuild (pure) ──────────────┘
 *                              │
 *              ┌───────────────┴───────────────┐
 *              │                               │
 *   student_tasks.verification_json    markTaskVerifiedComplete
 *   (every story, every sync)          + recordEvidence  (verified only, once)
 *
 * This module is the I/O shell. Every rule about what counts as done lives in
 * ./verifyDecision, which has no I/O at all.
 *
 * IDEMPOTENCY, three independent layers, because this awards credit:
 *   1. `markTaskVerifiedComplete` is first-write-wins — a replay never moves
 *      `verified_at`.
 *   2. Evidence is recorded only on the TRANSITION into verified (the task had
 *      no `verified_at` when we read it), so a second sync over the same commit
 *      records nothing.
 *   3. `recordEvidence` keys on `(enrollment, source, sourceRef)` with a unique
 *      index, so even two concurrent syncs that both saw `verified_at = null`
 *      produce exactly one award.
 *
 * WHAT THIS IS NOT: proof. A student can hand-edit `.colaberry/progress.json`
 * and tick every box. What the platform actually holds is an audit trail — the
 * commit sha behind every award, and a criteria list that came from the plan
 * rather than from the file. This is a learning platform, not a payments
 * system, and the defences are sized accordingly. See
 * docs/BUILD_VERIFICATION_CONTRACT.md.
 */
import Project from '../../../models/Project';
import StudentTask from '../../../models/StudentTask';
import { recomputeListStatusForTask } from '../../projects/listStatus';
import GitHubConnection from '../../../models/GitHubConnection';
import { getPublishedPlan } from '../planStore';
import {
  verifyStoryArtifacts,
  type StoryArtifactVerificationResult,
} from '../../artifacts/storyArtifactVerification';
import { markTaskVerifiedComplete } from '../../projects/projectWriteService';
import { recordEvidence } from '../../progression/evidenceEngine';
import { recomputeForEnrollment } from '../../progression/competencyEngine';
import { evaluateForEnrollment } from '../../progression/promotionService';
import { classifyError } from '../../../utils/errorClassifier';
import { getBudgetPerUnitXp } from '../../progression/pointsConfigService';
import {
  planStorySpecs,
  STORY_XP_KEY,
  commandCenterSpecForProject,
  totalUnits,
  storyPayout,
  specUnits,
} from './storyPoints';
import { connectedDemoMaterializedFor } from '../connectedDemoFlag';
import { productDemoMaterializedFor } from '../productDemoFlag';
import { threeSurfaceMaterializedFor } from '../threeSurfaceShape';
import { proposalStorySpecsFor } from './proposalStorySpecs';
import { award as awardPoints } from '../../pointsService';
import { env } from '../../../config/env';
import { parseProgressFile, ProgressParseErrorClass } from './progressContract';
import {
  decideBuild,
  summariseUnrecognisedCriteria,
  BuildRollup,
  PlanStorySpec,
  StoryVerdict,
  RepoTreeContext,
} from './verifyDecision';
import { boardStatusFor } from './boardStatus';
import { summariseRejectedClaims } from './rejectedClaimsSignal';
import { writeAccessOf } from '../repoConnect/connectionAccess';
import {
  readVerificationInputs,
  RepoReadError,
  RepoReadErrorClass,
} from './repoProgressReader';
import { storedConnect } from '../repoConnect/connectionAccess';
import {
  annotateReadError,
  applyVerificationLatch,
  ProgressReadError,
  VerificationRecord,
} from './verificationLatch';

/**
 * The points_config key a verified story awards against.
 *
 * A key of its own, deliberately not reusing the `project_task` card type: the
 * curriculum economy and the build economy should be tunable apart.
 *
 * THE AWARD MODEL IS A BUDGET, NOT A RATE. The row carries a whole-capstone
 * Builder XP budget which is divided across the stories in that project's
 * published plan, so decomposing the same work into more stories pays no more
 * than decomposing it into fewer. The budget is editable in `points_config`;
 * nothing here hardcodes it. See pointsConfigService.getBudgetPerUnitXp.
 *
 * Defined in ./storyPoints and re-exported here: the Projects page and the
 * Today tile price a story from the same module, so the number shown before
 * the work is the number paid after it.
 */
export { STORY_XP_KEY } from './storyPoints';

/** Stamped into `student_tasks.verified_by` so a completion names what granted it. */
export const VERIFIER_SOURCE = 'build_pipeline:repo_verification';

/**
 * Competency signal for a verified build story. Flat weights: this loop knows
 * the story was finished, not which skills it exercised, and inventing a
 * confident weighting from a story title would be signal we do not have.
 */
const STORY_COMPETENCIES = [
  { domain_id: 'architecture', weight: 1 },
  { domain_id: 'github', weight: 1 },
];

export type VerificationErrorClass =
  | RepoReadErrorClass
  | ProgressParseErrorClass
  | 'NoPublishedPlan'
  | 'NoWorkspaceRepo'
  | 'ProjectNotFound';

/**
 * Per-story state, as stored on the task and served to the portal.
 *
 * A MUTABLE VIEW of the last repo read — not the record. `verified_at` on the
 * task is the record. This is never allowed to lower a story below `verified`;
 * see verificationLatch.ts.
 */
export interface StoryVerificationRecord extends VerificationRecord {
  state: StoryVerdict['state'];
  /** When this verdict was reached. Distinct from verified_at, which never moves. */
  checked_at: string;
}

export interface BuildVerificationSummary {
  project_id: string;
  /** False when nothing could be read. `error_class` says why; nothing was written. */
  ok: boolean;
  error_class: VerificationErrorClass | null;
  /** One sentence for the student. Null when ok. */
  reason: string | null;
  plan_version: number | null;
  checked_at: string;
  rollup: BuildRollup & {
    /** Builder XP this run actually awarded: per-story rate x stories newly verified. */
    xp_awarded: number;
    /** Stories that crossed into verified on THIS run. */
    newly_verified: string[];
  };
  stories: Array<{ story_id: string } & StoryVerificationRecord>;
  /** Story ids in the progress file that the published plan does not have. */
  unknown_stories: string[];
  /** True when older commits exist beyond the read window. */
  window_truncated: boolean;
  /**
   * The branch the verdict was reached on. Null only when nothing could be read.
   *
   * Previously unanswerable: the reader passed no ref and GitHub silently chose,
   * so a student reporting "the portal cannot see my work" left no record of
   * where we had looked.
   */
  branch_read: string | null;
  /**
   * Non-default branches carrying commits that name a story, when the default
   * branch carried none.
   *
   * Non-empty means the student HAS done the work and it is not on the branch we
   * verify. That is a merge instruction, not a failure, and it is the difference
   * between "you have done nothing" and "your work is on `feature/x`".
   */
  unmerged_branches: string[];
  /**
   * Phase A2: what each story's artifact contract handed over at this commit.
   *
   * Null when the check is switched off, which is the default, and when no story in the plan
   * declares a contract. REPORT ONLY: nothing in here changes a story's state, its criteria or
   * its XP. It is attached to the summary so the first weekly cycle can measure what it would
   * have refused before anything refuses it.
   */
  story_artifacts: StoryArtifactVerificationResult | null;
}

export interface VerifyOptions {
  correlationId?: string;
  fetchImpl?: typeof fetch;
}

function log(event: string, correlationId: string | undefined, outcome: string, ctx: Record<string, unknown>): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: outcome === 'failure' ? 'error' : 'info',
    service: 'sbp-verification',
    event,
    correlation_id: correlationId ?? null,
    outcome,
    context: ctx,
  }));
}

const emptyRollup = (): BuildVerificationSummary['rollup'] => ({
  stories_total: 0, stories_verified: 0, stories_submitted: 0,
  stories_in_progress: 0, stories_not_started: 0,
  criteria_total: 0, criteria_passed: 0, qualifying_commits: 0,
  xp_awarded: 0, newly_verified: [],
});

function failure(
  projectId: string,
  error_class: VerificationErrorClass,
  reason: string,
): BuildVerificationSummary {
  return {
    project_id: projectId,
    ok: false,
    error_class,
    reason,
    plan_version: null,
    checked_at: new Date().toISOString(),
    rollup: emptyRollup(),
    stories: [],
    unknown_stories: [],
    window_truncated: false,
    branch_read: null,
    unmerged_branches: [],
    story_artifacts: null,
  };
}

/**
 * Run the loop for one project.
 *
 * NEVER THROWS for an expected condition — no plan, no repo, unreadable file,
 * GitHub rate limit. Each of those returns `ok: false` with a classified reason
 * the caller can render, because this runs behind a Sync button a student
 * presses and a 500 tells them nothing. Genuinely unexpected errors (a database
 * failure mid-write) still propagate: those are defects, not states.
 */
export async function verifyBuildFromRepo(
  projectId: string,
  opts: VerifyOptions = {},
): Promise<BuildVerificationSummary> {
  const startedAt = Date.now();

  const project = await Project.findByPk(projectId);
  if (!project) return failure(projectId, 'ProjectNotFound', 'That project does not exist.');
  const enrollmentId = String((project as any).enrollment_id ?? '');

  const stored = await getPublishedPlan(projectId);
  if (!stored) {
    return failure(
      projectId,
      'NoPublishedPlan',
      'This project has no published build plan yet, so there are no stories to verify against.',
    );
  }

  const connection = await GitHubConnection.findOne({ where: { project_id: projectId } });
  if (!connection?.repo_owner || !connection?.repo_name) {
    return failure(
      projectId,
      'NoWorkspaceRepo',
      'No workspace repo is provisioned for this project, so there is nothing to read.',
    );
  }

  /**
   * The stories to judge — the plan's, PLUS the Command Center (STORY-000,
   * which the plan deliberately never lists; without it that one story could
   * never be verified or finished). Built by storyPoints.planStorySpecs — the
   * ONE definition the Projects page and the Today tile also price from — so
   * what a student is shown is exactly what is judged and paid.
   *
   * The id is RESOLVED from the project, never assumed: an agent-domain board
   * carries `<domain>.STORY-000` and no bare row at all, so judging the bare id
   * there found no task and logged `sbp_verification_task_missing` on every run.
   * See `commandCenterSpecForProject`.
   */
  const commandCenterSpec = await commandCenterSpecForProject(projectId);
  const specs: PlanStorySpec[] = planStorySpecs(
    stored.plan,
    commandCenterSpec,
    /*
     * STORY-900 is judged when, and only when, the board actually carries it. The paragraph above
     * is the precedent: resolved from the project, never assumed from a setting. Had this read the
     * env flag, narrowing the rollout would have left every demo already materialized unjudgeable
     * and therefore unpaid, which is the same defect one feature further on.
     */
    await connectedDemoMaterializedFor(projectId),
    /*
     * STORY-950, resolved the same way and for the same reason: a row the materializer wrote that
     * this function does not grade is a week of a student's work that nothing verifies and nothing
     * pays. Reaching the fifth argument meant writing the fourth, and the choice was a resolver
     * that already exists or a hardcoded `false` asserting something this function never asked.
     * Zero STORY-950 rows exist today, so this changes no live award.
     */
    await productDemoMaterializedFor(projectId),
    /*
     * THE SHAPE, resolved the same way and for a sharper reason than pricing.
     *
     * Omitted, this defaulted false in every production path, so with `SBP_THREE_SURFACES` on the
     * student's board row listed the composed nineteen criteria and this function graded against
     * the old five. STORY-000 would have been verified — and the build marked complete — with the
     * operating demo and the product demo never written. The three-surface requirement was
     * enforced in the prompt and nowhere that checks anything.
     */
    await threeSurfaceMaterializedFor(projectId, commandCenterSpec?.id ?? null),
  );

  /*
   * JUDGED, NOT PAID: the P1-P7 proposal stories a gov board carries.
   *
   * Kept OUT of `specs` on purpose. `specs` is the pay list: the budget rate below is divided by its
   * units, and the show side (storyPoints) prices from the same list. Folding eight proposal rows in
   * would lower every gov build's per-story rate, which is a pay decision and not this fix. So they
   * are judged from `judgedSpecs` and skip the award. See proposalStorySpecs.ts, which also explains
   * why P8 ("mark submitted", Ali's) is never judged from the repo.
   */
  const proposalSpecs = await proposalStorySpecsFor(projectId, specs.map((s) => s.id), opts.correlationId);
  const unpaidStoryIds = new Set(proposalSpecs.map((s) => s.id));
  const judgedSpecs: PlanStorySpec[] = [...specs, ...proposalSpecs];

  let inputs;
  try {
    /**
     * NAME THE BRANCH. The connect flow recorded the repo's default branch on
     * this row; passing it means verification reads a branch we can state and log
     * rather than one GitHub chose for us silently.
     *
     * Not defaulted to `main` when absent — `Pamy77/colaberry-architect-workspace`
     * is on `master`, and a hardcoded default would have broken her build to fix
     * a diagnostic gap. Absent simply falls through to the previous behaviour.
     */
    inputs = await readVerificationInputs(
      {
        owner: connection.repo_owner,
        repo: connection.repo_name,
        branch: storedConnect(connection).default_branch ?? null,
      },
      { correlationId: opts.correlationId, fetchImpl: opts.fetchImpl, storyIds: judgedSpecs.map((s) => s.id) },
    );
  } catch (err: unknown) {
    if (err instanceof RepoReadError) {
      log('sbp_verification_read_failed', opts.correlationId, 'failure', {
        projectId, error_class: err.error_class, message: err.message,
      });
      return failure(projectId, err.error_class, readErrorMessage(err));
    }
    throw err;   // a defect, not a state — let it surface
  }

  // A malformed file is REJECTED, not read as "nothing done". Existing
  // verifications are untouched: this loop never revokes.
  //
  // It used to return here having written NOTHING, which sounds conservative
  // and is not: the row keeps whatever the last READABLE sync concluded, and
  // the portal renders that stale verdict as though it were this push's answer.
  // A student in exactly that position was told "None of the 5 acceptance
  // criteria are marked as passing yet" for hours while every sync was in fact
  // failing to parse her file, and she went back to re-verify finished code.
  // The reason is documented as "one sentence a student can act on"; it now
  // reaches them instead of stopping at the log line.
  const parsed = parseProgressFile(inputs.progressRaw);
  if (!parsed.ok && parsed.error_class !== 'ProgressFileMissing') {
    log('sbp_verification_progress_rejected', opts.correlationId, 'failure', {
      projectId, error_class: parsed.error_class, issues: parsed.issues ?? [],
    });
    await recordProgressReadError(
      projectId, judgedSpecs, { error_class: parsed.error_class, reason: parsed.reason }, opts,
    );
    return failure(projectId, parsed.error_class, parsed.reason);
  }

  /**
   * The repo as it stands, for the criterion path check.
   *
   * `writeAccessOf` returns null on every connection made before the permission
   * was captured — which is all 10 live rows today — and `criterionPaths` reads
   * that null as "enforce nothing against this student". That is deliberate
   * sequencing, not an oversight: until PR #1618 populates the field we cannot
   * tell a file we owed a student from a file they never added, and the cautious
   * direction is theirs. See criterionPaths.blameForMissing.
   *
   * Null `treePaths` (a tree we could not read) disables the check outright.
   */
  const tree: RepoTreeContext | null = inputs.treePaths
    ? { paths: inputs.treePaths, writeAccess: writeAccessOf(connection) }
    : null;

  const decision = decideBuild(judgedSpecs, parsed.ok ? parsed.file : null, inputs.commits, tree);
  const checkedAt = new Date().toISOString();
  /**
   * Phases A2 and A3, BEFORE the story loop, because the loop needs A3's decision in order to
   * gate the latch. Rides on this pass: the plan, the commits and the tree are already in hand,
   * so it adds no GitHub request.
   *
   * A2 is report only. A3 has its own flag, default off: `celebrate` records a celebration on the
   * transition and withholds nothing, `enforce` additionally stops a story completing while its
   * contract is unsatisfied. The celebration is COMPUTED there and written below, after the
   * acceptance half is known, because a story completes only when both halves hold.
   *
   * NEVER THROWS by its own contract, and awaited rather than fired off.
   */
  const alreadyLatched = new Set<string>(
    (await StudentTask.findAll({
      where: { project_id: projectId },
      attributes: ['story_id', 'verified_at'],
    }))
      .filter((t: any) => t.verified_at)
      .map((t: any) => String(t.story_id)),
  );

  let storyArtifacts: StoryArtifactVerificationResult | null = null;
  try {
    const result = await verifyStoryArtifacts({
      projectId,
      stories: (stored.plan?.stories ?? []) as Array<{ id?: string; artifacts?: unknown }>,
      treeEntries: inputs.treeEntries,
      headCommitSha: inputs.commits.length ? inputs.commits[0].sha : null,
      planVersion: stored.version,
      completedStoryIds: alreadyLatched,
    });
    storyArtifacts = result.mode === 'off' && result.stories_with_contract === 0 ? null : result;
    if (storyArtifacts && storyArtifacts.mode !== 'off') {
      log('story_artifact_check_completed', opts.correlationId, 'success', {
        projectId,
        mode: storyArtifacts.mode,
        completion_mode: storyArtifacts.completion_mode,
        stories_with_contract: storyArtifacts.stories_with_contract,
        satisfied: storyArtifacts.satisfied_total,
        outstanding: storyArtifacts.outstanding_total,
        held: storyArtifacts.held,
        tree_unreadable: storyArtifacts.tree_unreadable,
        rows_inserted: storyArtifacts.reports.reduce((n, r) => n + r.rows_inserted, 0),
        note: storyArtifacts.completion_mode === 'enforce'
          ? 'ENFORCING: a story whose contract is unsatisfied does not complete on this run'
          : 'no story state, criterion or XP was changed by this check',
      });
    }
  } catch (err: any) {
    // It is documented never to throw. A defect there must not cost a student the verification
    // this run already reached, and must never silently become an enforcement.
    log('story_artifact_check_failed', opts.correlationId, 'partial', {
      projectId, error: err?.message || String(err),
      note: 'verification stands; the artifact check records nothing and gates nothing this run',
    });
    storyArtifacts = null;
  }

  /** A3's report for one story, or null when A3 is off or the story declared no contract. */
  const artifactGateFor = (storyId: string) => {
    if (!storyArtifacts || storyArtifacts.completion_mode === 'off') return null;
    const r = storyArtifacts.reports.find((x) => x.story_id === storyId);
    return r && r.completion ? r : null;
  };


  /**
   * FIX 4 — the mismatch signal reaches a human.
   *
   * `rejected_claims` has been recorded since this loop shipped and read by
   * nothing. One line per run, not per claim, at `warn`, on the stream that
   * already carries this service's events. Emitted BEFORE the per-story loop so
   * a database failure partway through the writes cannot swallow the diagnosis.
   *
   * No student name, no email, no repo contents beyond the unmatched sentences
   * themselves — the project id is enough to find the row, and this is wording
   * drift, not fraud.
   */
  // MERGE NOTE: named `claimsDrift`, not `drift`. `summariseUnrecognisedCriteria`
  // (main, commit 509320a4) already binds `drift` further down this same
  // function for the separate unrecognised-criteria signal. Both signals are
  // kept: this one is the asserted-only `rejected_claims` warn line, that one is
  // the summary flattened onto `sbp_verification_completed`.
  const claimsDrift = summariseRejectedClaims(decision.verdicts);
  if (claimsDrift) {
    log('sbp_verification_claims_unmatched', opts.correlationId, 'partial', {
      projectId,
      plan_version: stored.version,
      claims_total: claimsDrift.claims_total,
      stories_affected: claimsDrift.stories_affected,
      samples: claimsDrift.samples,
      likely_wording_drift: claimsDrift.likely_wording_drift,
      note: claimsDrift.likely_wording_drift
        ? 'a story is held back by claims that match no criterion — check the plan wording against the repo'
        : 'unmatched claims on stories that are otherwise fine; informational',
    });
  }

  // The per-UNIT rate for THIS build: the capstone budget split across the
  // budget units in the published plan. Resolved once per run, before any
  // award, so every story verified on this run is paid at the same rate even if
  // the plan is republished mid-run.
  //
  // Deliberately the PLAN's units and not the units the student has finished —
  // otherwise the rate would climb as the build progressed and the first story
  // would be worth less than the last.
  //
  // `totalUnits(specs)`, NOT `specs.length`. The two were the same number for
  // every build that has ever run, so substituting one for the other was
  // invisible — until STORY-000 began carrying three surfaces in one row, at
  // which point dividing by the row count paid a third of the credit for the
  // same deliverables. The budget is split across the WORK the verifier judges,
  // not across how many rows that work is filed under. See `storyPoints`.
  //
  // Awards already written are never repriced. Evidence records are immutable
  // and idempotency-keyed, so a plan republished at a different unit count
  // changes the rate for stories verified from then on and leaves earned XP
  // exactly where it is. That is the intended behaviour: you keep what you
  // earned under the plan you earned it under.
  const unitsInPlan = totalUnits(specs);
  const storyAward = await getBudgetPerUnitXp(STORY_XP_KEY, unitsInPlan);
  if (storyAward.reason) {
    log('sbp_verification_award_unset', opts.correlationId, 'partial', {
      projectId,
      reason: storyAward.reason,
      stories_in_plan: specs.length,
      units_in_plan: unitsInPlan,
      note: 'evidence will be recorded but no Builder XP will move',
    });
  }

  /*
   * `story_id → units`, so the payout below can be resolved per verdict.
   *
   * Built from the SAME `specs` the rate was divided by. Looking the units up any other way —
   * re-reading the flag, re-deriving the shape — is how the numerator and the denominator come to
   * disagree, which is the arithmetic this change exists to close.
   */
  const unitsByStory = new Map(specs.map((s) => [s.id, specUnits(s)] as const));

  const stories: BuildVerificationSummary['stories'] = [];
  const newlyVerified: string[] = [];
  // Proposal Studio P4: stories that crossed into verified THIS run, with the commit behind them, so a screenshot
  // can be captured from the gov demo as proposal build evidence. No-ops for a non-gov project (no demo configured).
  const newlyVerifiedCaptures: Array<{ storyId: string; commitSha: string | null }> = [];
  let xpAwarded = 0;

  for (const verdict of decision.verdicts) {
    const live: StoryVerificationRecord = {
      state: verdict.state,
      criteria_total: verdict.criteria_total,
      criteria_passed: verdict.criteria_passed,
      outstanding: verdict.outstanding,
      commit_sha: verdict.commit_sha,
      commit_at: verdict.commit_at,
      reasons: verdict.reasons,
      rejected_claims: verdict.rejected_claims,
      checked_at: checkedAt,
    };

    const task = await StudentTask.findOne({ where: { project_id: projectId, story_id: verdict.story_id } });
    if (!task) {
      // The plan has a story the materializer never turned into a task. Worth a
      // line — it means the student cannot see this story at all — but not
      // worth aborting the rest of the run over.
      log('sbp_verification_task_missing', opts.correlationId, 'partial', { projectId, storyId: verdict.story_id });
      stories.push({ story_id: verdict.story_id, ...live });
      continue;
    }

    // Read BEFORE the write: this is what makes the award fire once. Layer 3
    // (recordEvidence's unique idempotency key) covers the race where two syncs
    // both read null here.
    const wasVerified = Boolean(task.verified_at);

    // THE LATCH. A story the platform already verified cannot be lowered by a
    // later read of the repo, because the verification is recorded here and the
    // repo is only where it happened. Applied before the write, so the stored
    // blob never states something the record contradicts — and applied again on
    // the read side, so a blob written by any other path cannot lie either.
    const record = applyVerificationLatch(
      live,
      { verified_at: task.verified_at, verified_by: task.verified_by, verified_ref: task.verified_ref },
      task.verification_json as Partial<VerificationRecord> | null,
    ) as StoryVerificationRecord;

    if (record.latched) {
      log('sbp_verification_latch_held', opts.correlationId, 'partial', {
        projectId, storyId: verdict.story_id, live_state: verdict.state,
        reason: 'already verified; the repo read is no longer able to confirm it',
      });
    }

    stories.push({ story_id: verdict.story_id, ...record });

    /*
     * Carry the state onto the board, not just into the blob. From `record`,
     * not `verdict`, so the latch has already run and a verified story cannot
     * be lowered by a repo read that no longer confirms it. The `verified_at`
     * guard is belt and braces: `complete` belongs to markTaskVerifiedComplete.
     */
    const nextStatus = task.verified_at ? null : boardStatusFor(record.state);
    await StudentTask.update(
      nextStatus && nextStatus !== task.status
        ? { verification_json: record, status: nextStatus }
        : { verification_json: record },
      { where: { id: task.id } },
    );

    /*
     * RI-7: roll the board state up onto the list. Only when the status actually
     * moved -- a run that writes nothing but the verification blob has not changed
     * what the list can say about itself, and re-deriving it would be one query per
     * story per sync for no new information. `recomputeListStatusForTask` is itself
     * no-op-safe, so this condition is an efficiency, not a correctness guard.
     */
    if (nextStatus && nextStatus !== task.status) {
      await recomputeListStatusForTask(String(task.id));
    }

    // Awarding still requires a LIVE verified verdict with a commit behind it.
    // The latch protects what was already earned; it must never be a second
    // route to earning something, or a story could be awarded off a record it
    // wrote itself.
    if (verdict.state !== 'verified' || !verdict.commit_sha) continue;

    /*
     * PHASE A3, THE ONLY LINE IN THIS SERVICE THAT WITHHOLDS ANYTHING.
     *
     * The acceptance criteria passed. Does the artifact contract permit completion? Only in
     * `enforce` mode is the answer acted on; in `celebrate` it is measured and reported and this
     * branch is never taken. A story with no contract returns null and is untouched, which is why
     * switching the flag on cannot freeze the roughly 200 stories that predate the rule, nor the
     * 67 published plans that carry no contract today.
     *
     * It can only ever withhold a completion that has not happened yet: a story already latched
     * comes back `already_complete` with `may_complete` true, so nothing earned is revoked.
     */
    const gate = artifactGateFor(verdict.story_id);
    if (gate && gate.completion && storyArtifacts
        && storyArtifacts.completion_mode === 'enforce' && !gate.completion.may_complete) {
      log('story_artifact_gate_held', opts.correlationId, 'partial', {
        projectId,
        storyId: verdict.story_id,
        verdict: gate.completion.verdict,
        outstanding: gate.completion.outstanding,
        reason: gate.completion.reason,
        note: 'acceptance passed; the artifact contract is not satisfied, so the story stays open',
      });
      continue;
    }

    await markTaskVerifiedComplete(projectId, verdict.story_id, {
      source: VERIFIER_SOURCE,
      ref: verdict.commit_sha,
      correlation_id: opts.correlationId ?? null,
    });

    /*
     * PHASE A3's CELEBRATION, fired here and nowhere else.
     *
     * After the latch, because a story completes only when its acceptance criteria pass AND its
     * artifacts are in place, and this is the first point where both are known. The sentence was
     * computed before the loop, where the contract and the artifact names live.
     *
     * It fires at most once for the life of a story: `gate.celebration` is non-null only on the
     * transition, and the row is refused by a unique index on (project, story) with no commit in
     * it, so a re-sync, a force-push and two concurrent syncs all land on the same key.
     *
     * Fail-soft. A celebration that cannot be written must never cost a student the completion
     * that earned it, so this is logged and the loop carries on.
     */
    if (gate && gate.celebration) {
      try {
        const { fireStoryCelebration } = await import('../../artifacts/storyArtifactVerification');
        const fired = await fireStoryCelebration({
          projectId,
          storyId: verdict.story_id,
          commitSha: verdict.commit_sha,
          planVersion: stored.version,
          celebration: gate.celebration,
        });
        log('story_celebration_fired', opts.correlationId, fired ? 'success' : 'partial', {
          projectId,
          storyId: verdict.story_id,
          rows: fired,
          headline: gate.celebration.headline,
          note: fired ? 'first time for this story' : 'already fired; nothing written',
        });
      } catch (err: any) {
        log('story_celebration_failed', opts.correlationId, 'partial', {
          projectId, storyId: verdict.story_id, error: err?.message || String(err),
          note: 'the completion stands; only the celebration was lost',
        });
      }
    }

    if (wasVerified || !enrollmentId) continue;

    // A proposal story completes above and pays nothing: it is judged outside the pay list.
    if (unpaidStoryIds.has(verdict.story_id)) continue;

    /*
     * WHAT THIS STORY PAYS — the per-unit rate times this story's units.
     *
     * Through `storyPayout`, the one function the project tree and the Today tile also price
     * from, because this file's companion states the rule both exist to keep: a number advertised
     * on a tile has to be the number the student is paid. A multiplication written out here as
     * well as there is the second definition that rule forbids.
     *
     * A verdict for a story that is not in `specs` cannot reach this line — the verdicts are
     * derived from the specs — but `specUnits` defaults to one anyway, so an unknown id is paid
     * one unit rather than nothing.
     */
    const storyPoints = storyPayout(storyAward.per_unit, { units: unitsByStory.get(verdict.story_id) });

    const awarded = await recordEvidence({
      enrollmentId,
      source: 'github_commit',
      // The commit sha IS the evidence reference. Prefixed with the story so two
      // stories legitimately finished in one commit each get their own record
      // rather than the second silently colliding with the first.
      sourceRef: `${verdict.story_id}@${verdict.commit_sha}`,
      typeSlug: STORY_XP_KEY,
      competencyWeights: STORY_COMPETENCIES,
      builderXpOverride: storyPoints,
    });
    if (awarded.created) {
      newlyVerified.push(verdict.story_id);
      newlyVerifiedCaptures.push({ storyId: verdict.story_id, commitSha: verdict.commit_sha });
      xpAwarded += awarded.builder_xp;
    }

    // THE HUD LEDGER. Builder XP above lives in `xp_events`; the topbar total
    // and every "+N pts" badge read `student_points_events`, a different table.
    // Until 2026-09-11 a verified story moved only the first, which is why
    // project work showed no points anywhere a student looks (Ali: "points
    // should be on the Today timeline for the project work"). Same rate, same
    // moment, idempotent on `(enrollment, event_key)`; keyed on the Today feed
    // ref `project:<task id>` so the feed can treat it exactly like a collected
    // blog or podcast. Not gated on `awarded.created`: a story verified before
    // this existed has its evidence row but no HUD row, and the key dedups.
    //
    // Fail-soft, after the evidence is written: the evidence record is the
    // truth and this is its mirror on a second table. A blip here must not
    // fail a sync whose verification already landed. Logged with an error
    // class so a missed mirror is findable, never silent.
    if (env.portalPointsAwardEnabled && storyPoints > 0) {
      try {
        await awardPoints(enrollmentId, {
          eventType: STORY_XP_KEY,
          eventKey: `project:${task.id}`,
          points: storyPoints,
          metadata: { project_id: projectId, story_id: verdict.story_id, commit_sha: verdict.commit_sha },
        });
      } catch (err) {
        log('sbp_verification_points_award_failed', opts.correlationId, 'failure', {
          projectId, storyId: verdict.story_id, points: storyPoints,
          error_class: classifyError(err),
          note: 'evidence and Builder XP are recorded; the HUD points row is missing for this story',
        });
      }
    }
  }

  // ── PROMOTION ───────────────────────────────────────────────────────────
  //
  // Shipping is what this program asks of a student, and until now it moved
  // nobody's rank. `evaluateForEnrollment` was reachable only from the
  // curriculum-card path, so someone could verify every story in their build and
  // sit at rank 0 forever. They did: ten people were found eligible and
  // unpromoted, two of whom had cleared every gate long before and had simply
  // never been looked at.
  //
  // ONLY ON NEW VERIFICATION. `newlyVerified` is empty on a re-sync that confirms
  // nothing new, and the workspace syncs on arrival, so evaluating unconditionally
  // would put two writes behind every page load.
  //
  // NON-FATAL BY DESIGN. Reading the repo is what the caller actually asked for. A
  // promotion that throws must not turn a successful verification into a failed
  // sync and lose the student their confirmed stories. Nothing is lost by
  // deferring: the evidence that makes someone eligible is already durable, so the
  // next verification re-evaluates them.
  if (newlyVerified.length > 0 && enrollmentId) {
    try {
      await recomputeForEnrollment(enrollmentId);
      const promotion = await evaluateForEnrollment(enrollmentId);
      log('sbp_promotion_evaluated', opts.correlationId, 'success', {
        projectId,
        newly_verified: newlyVerified.length,
        promoted: promotion.promoted,
        level: promotion.level,
        rank: promotion.rank,
      });
    } catch (err: any) {
      log('sbp_promotion_failed', opts.correlationId, 'partial', {
        projectId,
        error_class: classifyError(err),
        error: err?.message,
        reason: 'verification stands; the next sync re-evaluates',
      });
    }
  }

  // Proposal Studio P4: capture a demo screenshot for each newly-verified story (proposal build evidence).
  // NON-FATAL + no-op for a non-gov project (no demo row). Like the promotion block, the verification result is
  // what the caller asked for; a capture hiccup must never fail the sync.
  if (newlyVerifiedCaptures.length > 0) {
    try {
      const { enqueueStoryArtifactCaptures } = await import('../../factory/proposal/captureStoryArtifact');
      await enqueueStoryArtifactCaptures(projectId, newlyVerifiedCaptures);
    } catch (err: any) {
      log('gov_build_artifact_capture_failed', opts.correlationId, 'partial', { projectId, error_class: classifyError(err), error: err?.message, reason: 'verification stands; artifacts can be re-captured' });
    }
  }

  // Recount from the LATCHED records, not from the raw verdicts. Otherwise the
  // summary the sync response hands back still says "0 verified" for a build
  // whose stories the platform is holding at verified — the same defect one
  // layer up, and the number a student actually looks at after pressing Sync.
  const summary: BuildVerificationSummary = {
    project_id: projectId,
    ok: true,
    error_class: null,
    reason: null,
    plan_version: stored.version,
    checked_at: checkedAt,
    rollup: {
      ...decision.rollup,
      stories_verified: stories.filter((s) => s.state === 'verified').length,
      stories_submitted: stories.filter((s) => s.state === 'submitted').length,
      stories_in_progress: stories.filter((s) => s.state === 'in_progress').length,
      stories_not_started: stories.filter((s) => s.state === 'not_started').length,
      criteria_passed: stories.reduce((n, s) => n + s.criteria_passed, 0),
      xp_awarded: xpAwarded,
      newly_verified: newlyVerified,
    },
    stories,
    unknown_stories: decision.unknown_stories,
    window_truncated: inputs.window_truncated,
    branch_read: inputs.branch_read,
    unmerged_branches: inputs.unmerged_branches,
    story_artifacts: storyArtifacts,
  };

  /**
   * THE DRIFT SIGNAL, ON THE LINE SOMEBODY ACTUALLY READS.
   *
   * `sbp_verification_completed` is the one event emitted on every run, and it
   * carried eight fields, none of which was the rejection list. So a build whose
   * progress file was full of criteria the plan has never heard of logged
   * identically to a build that was simply early: `verified: 0`, and nothing
   * else to look at. Across 493 task rows there was not one non-empty
   * `rejected_claims` in the database, and no log line would have shown one
   * either.
   *
   * Flattened onto the completion event rather than raised as its own alert,
   * because this is wording drift, not an incident — see
   * `summariseUnrecognisedCriteria` for the proportionality argument and for why
   * `asserted` and `unasserted` are counted apart rather than summed.
   *
   * `null` when there is no drift, so a clean run logs `drift: null` and stays
   * one line instead of growing an empty object on every sync.
   */
  const drift = summariseUnrecognisedCriteria(decision.verdicts);

  // A student whose work exists but sits off the verified branch is the one case
  // where "nothing is passing" is actively misleading. Logged at warn so it is
  // greppable when they open a ticket saying the portal cannot see their work.
  if (inputs.unmerged_branches.length > 0) {
    log('sbp_verification_evidence_off_branch', opts.correlationId, 'partial', {
      projectId,
      branch_read: inputs.branch_read,
      unmerged_branches: inputs.unmerged_branches,
      note: 'story commits exist on other branches; verdict is default-branch only',
    });
  }

  log('sbp_verification_completed', opts.correlationId, 'success', {
    projectId,
    duration_ms: Date.now() - startedAt,
    plan_version: stored.version,
    verified: summary.rollup.stories_verified,
    submitted: summary.rollup.stories_submitted,
    newly_verified: newlyVerified,
    xp_awarded: xpAwarded,
    unknown_stories: decision.unknown_stories,
    commits_scanned: inputs.commits_scanned,
    // The asserted subset, verbatim — this is the field the event was missing.
    rejected_claims: decision.verdicts.flatMap((v) => v.rejected_claims),
    // And the whole signal, including the unticked half that produced nothing at all.
    unrecognised_criteria: drift,
  });

  return summary;
}

/**
 * Tell every story on the build that the progress file could not be read.
 *
 * THE ONLY WRITE ON THE REJECT PATH, and deliberately the narrowest one that
 * exists: `verification_json` and nothing else. No `markTaskVerifiedComplete`,
 * no `recordEvidence`, no touch of `verified_at` / `verified_by` /
 * `verified_ref`. A file we could not read is the weakest evidence there is —
 * it may not award anything and it may not revoke anything.
 *
 * VERIFIED STORIES ARE SKIPPED ENTIRELY. Their record already says the work is
 * done and banked, there is nothing for the student to act on, and leaving the
 * row untouched is the strongest possible statement that the latch is not in
 * play here.
 *
 * IDEMPOTENT. The written record is a pure function of (prior record, error)
 * and `annotateReadError` is a fixed point, so a student mashing Sync against a
 * broken file converges on one state and stays there. The write is
 * unconditional rather than diffed first: re-writing an identical blob costs
 * one UPDATE and removes a branch that could otherwise skip a row whose stored
 * copy had drifted.
 *
 * FAILS SOFT per story. One unwritable row must not cost the other nineteen
 * their message, and the caller's `failure(...)` is returned either way — this
 * function only ever adds honesty to what the student sees.
 */
async function recordProgressReadError(
  projectId: string,
  specs: PlanStorySpec[],
  err: ProgressReadError,
  opts: VerifyOptions,
): Promise<void> {
  let annotated = 0;
  let skippedVerified = 0;

  for (const spec of specs) {
    try {
      const task = await StudentTask.findOne({ where: { project_id: projectId, story_id: spec.id } });
      if (!task) continue;
      if (task.verified_at) { skippedVerified += 1; continue; }

      const next = annotateReadError(task.verification_json as Partial<VerificationRecord> | null, err);
      await StudentTask.update({ verification_json: next }, { where: { id: task.id } });
      annotated += 1;
    } catch (e: unknown) {
      log('sbp_verification_read_error_write_failed', opts.correlationId, 'partial', {
        projectId,
        storyId: spec.id,
        error_class: (e as { name?: string })?.name ?? 'Error',
        message: (e as { message?: string })?.message,
      });
    }
  }

  log('sbp_verification_read_error_recorded', opts.correlationId, 'partial', {
    projectId,
    error_class: err.error_class,
    stories_annotated: annotated,
    stories_skipped_verified: skippedVerified,
    note: 'the student now sees why the file could not be read; nothing was awarded or revoked',
  });
}

/** A student-facing sentence per upstream failure class. Never the raw GitHub body. */
function readErrorMessage(err: RepoReadError): string {
  switch (err.error_class) {
    case 'RateLimited':
      return err.retry_after_s
        ? `GitHub is rate-limiting us right now. Try again in about ${err.retry_after_s} seconds — nothing was lost.`
        : 'GitHub is rate-limiting us right now. Try again in a few minutes — nothing was lost.';
    case 'RepoNotFound':
      return 'Your workspace repo could not be found on GitHub. It may have been renamed or deleted.';
    case 'Unauthorized':
      return 'The platform could not read your workspace repo. Tell your instructor — this is on our side, not yours.';
    case 'UpstreamTimeout':
      return 'GitHub did not answer in time. Try Sync again in a moment.';
    case 'ConfigError':
      return 'The platform is not configured to read GitHub right now. Tell your instructor.';
    default:
      return 'GitHub could not be read right now. Try Sync again in a moment.';
  }
}
