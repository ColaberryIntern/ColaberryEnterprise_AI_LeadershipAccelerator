/**
 * clientBuildGate - may this publish go ahead, and may it load build tasks?
 *
 * 2026-12-29 (Ali): the first real client's thin 8-story plan published itself and loaded its tasks with nobody
 * looking. A client's quick demo still builds itself; the build plan waits for Ali, and no task loads before that.
 *
 * WHO IS A CLIENT is a positive fact, never `setup_mode = 'platform'`: gov projects and Open House live builds are
 * in platform mode too and are not held here. It is `build_intake.client_build`, written before generation starts,
 * or, for rows older than that column, an Enterprise intake whose understanding was handed to this project.
 *
 * WHEN IT CANNOT TELL (the lookup failed) a platform-mode publish is refused with 503 and can be retried. A build
 * whose intake plainly says 'student' goes ahead.
 */
export const CLIENT_PLAN_NOT_APPROVED = 'ClientPlanNotApproved';

export interface ClientBuildFacts {
  isClient: boolean;
  /** Any of the plan's own stories is on the board. */
  hasStoryTasks: boolean;
  publishedSha: string | null;
}

export interface ClientPublishDecision {
  client: boolean;
  action: 'allow' | 'refuse';
  /** False = publish the plan and queue the pages, and put nothing on the board. */
  loadTasks: boolean;
  /** Which stored plan the publish acts on. A held draft may be newer than the published plan. */
  target: 'latest' | 'published';
  reason: string;
  status?: 409 | 503;
  errorClass?: string;
}

/** One read. Throws when the answer is missing or malformed. */
export async function clientBuildFacts(projectId: string): Promise<ClientBuildFacts> {
  // Imported here, not at module scope: the publish suites mock config/database.
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const rows = await sequelize.query<{ is_client: boolean; has_story_tasks: boolean; published_sha: string | null }>(
    `SELECT (EXISTS (SELECT 1 FROM build_intake WHERE project_id::text = :projectId AND client_build)
             OR EXISTS (SELECT 1 FROM project_understandings u
                          JOIN enterprise_intakes i ON i.understanding_id::text = u.id::text
                         WHERE u.build_handoff ->> 'project_id' = :projectId)) AS is_client,
            EXISTS (SELECT 1 FROM student_tasks
                     WHERE project_id::text = :projectId AND story_id LIKE 'STORY-%'
                       AND story_id NOT IN ('STORY-000', 'STORY-900', 'STORY-950')) AS has_story_tasks,
            (SELECT plan_sha256 FROM build_plans
              WHERE project_id::text = :projectId AND status = 'published' ORDER BY version DESC LIMIT 1) AS published_sha`,
    { replacements: { projectId }, type: QueryTypes.SELECT },
  );
  const r = rows[0];
  if (typeof r?.is_client !== 'boolean') throw new Error('client build lookup returned no row');
  return { isClient: r.is_client, hasStoryTasks: r.has_story_tasks === true, publishedSha: r.published_sha ?? null };
}

const NOT_CLIENT: ClientPublishDecision = { client: false, action: 'allow', loadTasks: true, target: 'latest', reason: 'not_a_client_build' };

/** The rules, given the facts. PURE. */
export function decideClientPublish(f: ClientBuildFacts, p: { expectedSha: string; hasApproval: boolean }): ClientPublishDecision {
  if (!f.isClient) return NOT_CLIENT;
  const base = { client: true, action: 'allow' as const };
  if (f.publishedSha && f.publishedSha === p.expectedSha) {
    // Publishing the live plan again: recovers a failed page build, or finishes an approval whose task load failed.
    return p.hasApproval
      ? { ...base, loadTasks: true, target: 'published', reason: 'approved_again' }
      : { ...base, loadTasks: f.hasStoryTasks, target: 'published', reason: 'same_version' };
  }
  if (p.hasApproval) return { ...base, loadTasks: true, target: 'latest', reason: 'approved' };
  if (!f.publishedSha) return { ...base, loadTasks: false, target: 'latest', reason: 'first_publish_for_the_demo' };
  return {
    client: true, action: 'refuse', loadTasks: false, target: 'latest', status: 409,
    errorClass: CLIENT_PLAN_NOT_APPROVED, reason: 'This client plan has not been approved. Approve it on the client page.',
  };
}

/** Read-only: safe to call on production to see what a publish would do. */
export async function clientPublishDecision(projectId: string, p: { expectedSha: string; hasApproval: boolean }): Promise<ClientPublishDecision> {
  try {
    return decideClientPublish(await clientBuildFacts(projectId), p);
  } catch (err) {
    const mode = await strictSetupMode(projectId);
    logLookupFailure(projectId, err, mode);
    if (mode === 'student') return NOT_CLIENT;
    return {
      client: false, action: 'refuse', loadTasks: false, target: 'latest', status: 503, errorClass: 'ClientBuildUnknown',
      reason: 'Could not check whether this is a client build. Nothing was published. Try again.',
    };
  }
}

/** For dates only: does this project take its dates from its board? When unsure, a platform build does (undated at worst). */
export async function datesComeFromBoard(projectId: string): Promise<boolean> {
  try {
    return (await clientBuildFacts(projectId)).isClient;
  } catch (err) {
    const mode = await strictSetupMode(projectId);
    logLookupFailure(projectId, err, mode);
    return mode === 'platform';
  }
}

/** 'unknown' when it cannot be read. setupModeFor answers 'student' there, which would open the gate. */
async function strictSetupMode(projectId: string): Promise<'student' | 'platform' | 'unknown'> {
  try {
    const { getIntake } = await import('./planStore');
    return (await getIntake(projectId))?.setup_mode === 'platform' ? 'platform' : 'student';
  } catch {
    return 'unknown'; // the caller logs the lookup failure that led here
  }
}

function logLookupFailure(projectId: string, err: unknown, mode: string): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'warn', service: 'sbp-orchestrator', event: 'client_build_lookup_failed',
    outcome: 'partial', error_class: (err as Error)?.name ?? 'Error', context: { projectId, setup_mode: mode, message: (err as Error)?.message },
  }));
}
