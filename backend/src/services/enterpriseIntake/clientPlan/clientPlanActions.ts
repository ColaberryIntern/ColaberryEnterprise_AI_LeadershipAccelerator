/**
 * clientPlanActions - what a person can do with a client's build plan: read it, add notes, build it again, approve it,
 * rebuild the hosted pages. Nothing here writes to the client or sends anything.
 *
 * APPROVE is the only door through which a client's stories reach their board. It takes the same claim a generation
 * takes, so a plan cannot change while it is being approved and two clicks publish once. If the publish fails after the
 * plan went live, approving the same plan again finishes the job: it answers "already done" only when the plan is
 * published AND every one of its stories is on the board.
 */
import EnterpriseIntake from '../../../models/EnterpriseIntake';
import type { BuildPlan } from '../../sbp/planContract';
import { beginClientPlan, clientPlanTarget, runClientPlan, type BeginResult } from './clientPlanGenerate';
import {
  claimClientPlan, finishClientPlan, planNotesOf, planRunning, planStateOf, saveClientPlanNotes, type ClientPlanState,
} from './clientPlanStore';
import type { PlanFlag } from './clientPlanChecks';
import type { ClientPlanNotes } from './clientPlanSources';

export class ClientPlanRefused extends Error {
  readonly name = 'ClientPlanRefused';
  constructor(readonly status: 404 | 409, readonly code: string, message: string, readonly flags?: PlanFlag[]) {
    super(message);
  }
}

const SAY: Record<Extract<BeginResult, { ok: false }>['reason'], string> = {
  not_found: 'No such client',
  no_project: 'There is no build project for this client yet. Their demo has to start first.',
  tasks_loaded: 'Build tasks are already on the board, so the plan is not written again.',
  running: 'A plan is being written or approved right now. Try again when it is done.',
  used_up: 'Every automatic try was used.',
};

const log = (event: string, context: Record<string, unknown>, outcome: 'success' | 'failure' = 'success', error_class?: string) =>
  (outcome === 'failure' ? console.error : console.log)(JSON.stringify({
    timestamp: new Date().toISOString(), level: outcome === 'failure' ? 'error' : 'info', service: 'enterprise-client-plan',
    event, outcome, ...(error_class ? { error_class } : {}), context,
  }));

async function load(intakeId: string) {
  const intake = await EnterpriseIntake.findByPk(intakeId);
  if (!intake) throw new ClientPlanRefused(404, 'not_found', SAY.not_found);
  return { intake, target: await clientPlanTarget(intake) };
}

/** Story id to its date, for the plan's own stories on the board. */
async function board(projectId: string): Promise<Map<string, Date | null>> {
  const { default: StudentTask } = await import('../../../models/StudentTask');
  const rows = await StudentTask.findAll({ where: { project_id: projectId }, attributes: ['story_id', 'due_on'] });
  return new Map(rows.filter((r) => /^STORY-/.test(String(r.story_id))).map((r) => [String(r.story_id), r.due_on ? new Date(r.due_on) : null]));
}

export type PagesState = 'none' | 'building' | 'failed' | 'behind' | 'current';

async function pagesOf(projectId: string, publishedVersion: number | null) {
  const { latestRunForProject, STALE_RUN_MINUTES } = await import('../../sbp/platformBuild/runStore');
  const { activePagePlanVersions } = await import('../../sbp/platformBuild/artifactStore');
  const [run, pages] = await Promise.all([latestRunForProject(projectId), activePagePlanVersions(projectId)]);
  // Older than any run can take = it died without a word. The rebuild marks it failed; say so here, or its button hides.
  const died = run && !['uploaded', 'failed'].includes(run.status) && Date.now() - new Date(run.created_at).getTime() > STALE_RUN_MINUTES * 60_000;
  const state: PagesState = !run ? 'none'
    : run.status === 'failed' || died ? 'failed'
      : run.status !== 'uploaded' ? 'building'
        : publishedVersion !== null && publishedVersion > run.plan_version ? 'behind' : 'current';
  return {
    state, canRebuild: publishedVersion !== null && ['none', 'failed', 'behind'].includes(state),
    pages: pages.map((p) => ({ kind: p.kind, planVersion: p.plan_version, builtAt: p.built_at })),
  };
}

const outline = (plan: BuildPlan) => ({
  releases: [...plan.releases].sort((a, b) => a.key.localeCompare(b.key)).map((r) => ({
    key: r.key, name: r.name, goal: r.goal, stories: plan.stories.filter((s) => s.release === r.key).map((s) => ({ id: s.id, title: s.title })),
  })),
  requirements: plan.requirements.map((r) => ({ id: r.id, statement: r.statement })),
});

/** Everything the plan card shows. Read only. */
export async function clientPlanReview(intakeId: string) {
  const { intake, target } = await load(intakeId);
  // The reason in plain words is the card's job (from error_class); the raw message is in the server log only.
  const stored = planStateOf(intake);
  const state = stored && { ...stored, error: undefined };
  const shared = { running: planRunning(intake), notes: planNotesOf(intake), attempts: intake.client_plan_attempts || 0 };
  if (!target) return { ...shared, project: false as const, plan: state, outline: null, published: null, storiesOnBoard: 0, pages: null };
  const { getPlan, getPublishedPlan } = await import('../../sbp/planStore');
  const [draft, published, tasks] = await Promise.all([
    state?.version ? getPlan(target.projectId, state.version) : null, getPublishedPlan(target.projectId), board(target.projectId),
  ]);
  return {
    ...shared, project: true as const, plan: state,
    outline: draft ? outline(draft.plan) : null,
    published: published ? { version: published.version, stories: published.plan.stories.length } : null,
    storiesOnBoard: tasks.size,
    pages: await pagesOf(target.projectId, published?.version ?? null),
  };
}

export type ClientPlanReviewData = Awaited<ReturnType<typeof clientPlanReview>>;

export async function updateClientPlanNotes(intakeId: string, notes: ClientPlanNotes): Promise<ClientPlanNotes> {
  await load(intakeId);
  await saveClientPlanNotes(intakeId, notes);
  return notes;
}

/** Start writing the plan and return. It takes minutes; the card polls. */
export async function startClientPlan(intakeId: string): Promise<void> {
  const begun = await beginClientPlan(intakeId, { auto: false });
  if (!begun.ok) throw new ClientPlanRefused(begun.status, begun.reason, SAY[begun.reason]);
  void runClientPlan(begun, { auto: false });
}

/** Today in Central time, as a plain date: an evening approval is not dated tomorrow. */
const centralToday = (now: Date): Date =>
  new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(now)}T00:00:00.000Z`);

export interface ApproveInput { expectedSha: string; acknowledgeFlags: string[]; by: string }

export async function approveClientPlan(intakeId: string, input: ApproveInput, now = new Date()): Promise<{ status: 'approved' | 'already_done'; stories: number }> {
  const token = await (async () => {
    await load(intakeId);
    return claimClientPlan(intakeId, { auto: false });
  })();
  if (!token) throw new ClientPlanRefused(409, 'running', SAY.running);
  let state: ClientPlanState | null | undefined; // undefined until it has been read under the claim
  try {
    // Read again now that nothing else can change it.
    const { intake, target } = await load(intakeId);
    state = planStateOf(intake);
    if (!target) throw new ClientPlanRefused(409, 'no_project', SAY.no_project);
    if (!state?.sha || !state.version) throw new ClientPlanRefused(409, 'no_plan', 'There is no plan to approve yet.');
    if (state.sha !== input.expectedSha) throw new ClientPlanRefused(409, 'plan_changed', 'The plan changed since you opened it. Reload and read it again.');
    const flags = state.flags || [];
    if (flags.some((f) => f.code === 'not_publishable')) throw new ClientPlanRefused(409, 'not_publishable', 'This plan has a gap and cannot be published. Build it again.', flags);
    const unread = flags.filter((f) => !input.acknowledgeFlags.includes(f.code));
    if (unread.length) throw new ClientPlanRefused(409, 'flags', 'Check these points first, then approve.', unread);

    const { getPlan, getPublishedPlan } = await import('../../sbp/planStore');
    const [draft, published, onBoard] = await Promise.all([getPlan(target.projectId, state.version), getPublishedPlan(target.projectId), board(target.projectId)]);
    if (!draft || draft.plan_sha256 !== state.sha) throw new ClientPlanRefused(409, 'plan_changed', 'The stored plan is not the one you read. Build it again.');
    const approved: ClientPlanState = { ...state, status: 'approved', at: now.toISOString(), approved_by: input.by, error: undefined, error_class: undefined };
    if (published?.plan_sha256 === state.sha && draft.plan.stories.every((s) => onBoard.has(s.id))) {
      if (state.status !== 'approved') state = approved;
      return { status: 'already_done', stories: draft.plan.stories.length };
    }
    if (!target.enrollmentId) throw new ClientPlanRefused(409, 'no_project', SAY.no_project);

    const { clientBuildSchedule } = await import('../../sbp/clientBuildSchedule');
    const { publishBuild } = await import('../../sbp/sbpOrchestrator');
    const { markClientBuild } = await import('../../sbp/clientBuildGate');
    const { repoForProject } = await import('../../sbp/workspaceRepo');
    const dated = new Map([...onBoard].filter((e): e is [string, Date] => e[1] !== null));
    await markClientBuild(target.projectId);
    await publishBuild(target.projectId, {
      enrollmentId: target.enrollmentId, expectedSha: state.sha, repo: await repoForProject(target.projectId),
      clientApproval: { schedule: clientBuildSchedule(draft.plan, centralToday(now), dated) },
    });
    state = approved;
    log('enterprise_client_plan_approved', { intake_id: intakeId, version: draft.version, stories: draft.plan.stories.length, flags: flags.map((f) => f.code) });
    return { status: 'approved', stories: draft.plan.stories.length };
  } catch (err) {
    if (!(err instanceof ClientPlanRefused)) {
      log('enterprise_client_plan_approve_failed', { intake_id: intakeId, message: String((err as Error)?.message || err).slice(0, 200) }, 'failure', (err as { error_class?: string })?.error_class || (err as Error)?.name);
    }
    throw err;
  } finally {
    await release(intakeId, token, state);
  }
}

/** Let the claim go with the state as it now stands. A failure here leaves it to go stale, and is logged. */
async function release(intakeId: string, token: string, state: ClientPlanState | null | undefined): Promise<void> {
  try {
    await finishClientPlan(intakeId, token, state);
  } catch (err) {
    log('enterprise_client_plan_release_failed', { intake_id: intakeId, message: String((err as Error)?.message || err).slice(0, 200) }, 'failure', 'UpstreamUnavailable');
  }
}

const REBUILD_SAY = {
  flag_off: 'Hosted page builds are switched off on the server.',
  daily_cap: "Today's limit for page builds is reached. Try again tomorrow.",
  in_flight: 'The pages are being built right now.',
  attempts_exhausted: 'Three page builds failed for this client. The cause has to be fixed first.',
  dispatch_failed: 'The build could not be started. The pages that are up did not change. Try again.',
} as const;

export async function rebuildClientPages(intakeId: string): Promise<{ planVersion: number }> {
  const { target } = await load(intakeId);
  if (!target) throw new ClientPlanRefused(409, 'no_project', SAY.no_project);
  const { getPublishedPlan } = await import('../../sbp/planStore');
  const published = await getPublishedPlan(target.projectId);
  if (!published) throw new ClientPlanRefused(409, 'no_plan', 'There is no published plan to build pages from.');
  const { canRebuild, state } = await pagesOf(target.projectId, published.version);
  // 'building' goes on: only the queue can tell a live run from one that died hours ago.
  if (!canRebuild && state !== 'building') throw new ClientPlanRefused(409, 'up_to_date', 'The pages already match the published plan.');
  const { rebuildPlatformPages } = await import('../../sbp/platformBuild/queue');
  const outcome = await rebuildPlatformPages({
    projectId: target.projectId, enrollmentId: target.enrollmentId, planVersion: published.version, planSha256: published.plan_sha256,
    correlationId: published.correlation_id, setupMode: 'platform',
  });
  if (outcome !== 'dispatched') throw new ClientPlanRefused(409, outcome, REBUILD_SAY[outcome]);
  log('enterprise_client_pages_rebuild', { intake_id: intakeId, plan_version: published.version });
  return { planVersion: published.version };
}
