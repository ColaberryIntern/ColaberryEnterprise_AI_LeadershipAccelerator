/**
 * R5 Phase 1 — the job that puts Basecamp todos on the evidence spine.
 *
 * ── IT MAKES NO BASECAMP CALLS ───────────────────────────────────────────────────────────
 *
 * Worth stating plainly, because the ticket's title ("pull todos... into the spine") reads
 * as though it should. `bcSyncService` already mirrors every todo into `ops_bc_todos` every
 * two minutes — 8,368 rows across 56 projects, measured 2026-11-29. Calling Basecamp again
 * would add a second rate-limited consumer, a second token dependency and a second thing to
 * retry, to re-fetch rows already sitting in Postgres. So this reads the mirror.
 *
 * That has a real consequence worth being honest about: this job is only as fresh as
 * `bcSyncService`, and inherits its blind spots. It is not an independent check on Basecamp.
 *
 * ── THE FAILURE PATHS, DECIDED FIRST ─────────────────────────────────────────────────────
 *
 * 1. THE MIRROR READ FAILS. The run is recorded `failed` with its error class and nothing is
 *    linked. The drill-downs then stop claiming their empty timelines are measured zeros,
 *    which is the whole reason the run table exists.
 * 2. ONE LINK IS REFUSED. Counted as `rejected`, the loop continues, and the run ends
 *    `partial`. One bad declaration must not cost the other 200 links, and a run that linked
 *    most of what it found must not report plain success.
 * 3. A LINK IS BLOCKED BECAUSE A HUMAN UNLINKED IT. Counted separately and NOT as an error.
 *    R3 rule 2 is working exactly as designed; a job that logged this as a failure would
 *    teach whoever reads the panel that Ali's corrections are breakage.
 * 4. THE CAP IS HIT. See `MAX_LINKS_PER_RUN`. Reported, never silent.
 * 5. NO RETRY, NO TIMEOUT, NO CIRCUIT BREAKER, and that is deliberate rather than missing.
 *    Every call here is to our own Postgres; there is no external boundary to protect. The
 *    next scheduled run is the retry, and because linking is idempotent that costs nothing.
 */
import { randomUUID } from 'crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { IngestibleTodo } from './basecampInitiativeMap';
import { buildIngestionPlan, type IngestionPlan } from './basecampTodoIngestionPlan';
import { EvidenceLinkRejected, linkEvidence } from './evidenceLinkService';
import {
  finishRun,
  getEffectiveMap,
  startRun,
  type IngestionStatus,
  type IngestionTrigger,
} from './revenueIngestionService';

export const SOURCE_SYSTEM = 'basecamp_todo';

/**
 * The most links one run will attempt.
 *
 * With the three-entry seed this is never reached: about 256 todos match. It exists because
 * a single assignment can change that enormously — declaring "Ali Personal" would make one
 * run attempt 4,180 links, each of which is up to two round trips, and a job that quietly
 * takes twenty minutes while holding a connection is how a two-minute cron becomes an
 * outage. Hitting the cap is reported, so the answer is a finer-grained declaration rather
 * than a mystery.
 */
export const MAX_LINKS_PER_RUN = Math.max(
  1, Number(process.env.R5_MAX_LINKS_PER_RUN) || 2000,
);

interface TodoRow {
  bc_id: string;
  project_id: string;
  todolist_id: string | null;
  todolist_name: string | null;
  project_name: string | null;
  title: string;
  status: string;
  bc_app_url: string | null;
  bc_created_at: Date | string;
}

/**
 * Read the mirror.
 *
 * The join to `ops_bc_projects` is a LEFT one on purpose: a todo whose project row has not
 * synced yet is still evidence, and an inner join would drop it silently. Its proposal would
 * then show as "(unnamed project NNN)", which is ugly and findable, rather than absent.
 */
export async function readIngestibleTodos(): Promise<IngestibleTodo[]> {
  const rows = await sequelize.query<TodoRow>(
    `SELECT t.bc_id, t.project_id, t.todolist_id, t.todolist_name,
            p.name AS project_name, t.title, t.status, t.bc_app_url, t.bc_created_at
       FROM ops_bc_todos t
       LEFT JOIN ops_bc_projects p ON p.bc_id = t.project_id
      ORDER BY t.bc_created_at DESC`,
    { type: QueryTypes.SELECT },
  );

  return rows.map((r) => ({
    bcId: String(r.bc_id),
    projectId: String(r.project_id),
    todolistId: r.todolist_id === null ? null : String(r.todolist_id),
    todolistName: r.todolist_name,
    projectName: r.project_name,
    title: r.title,
    appUrl: r.bc_app_url,
    status: r.status,
    createdAt: r.bc_created_at instanceof Date ? r.bc_created_at : new Date(r.bc_created_at),
  }));
}

export interface IngestionRunResult {
  status: IngestionStatus;
  runId: string | null;
  correlationId: string;
  considered: number;
  matched: number;
  createdLinks: number;
  alreadyLinked: number;
  blockedByUnlink: number;
  rejected: number;
  /** True when `MAX_LINKS_PER_RUN` stopped the run short of its own plan. */
  truncated: boolean;
  skipped: Record<string, number>;
  errorClass: string | null;
  errorSummary: string | null;
  /** Undeclared containers, biggest first. The coverage gap, named. */
  unmatchedContainers: IngestionPlan['unmatchedContainers'];
}

/**
 * Decide the run's status from what happened.
 *
 * Separated out and exported so it can be asserted on directly. The rule "a run that refused
 * some of its work does not get to report success" is the kind of thing that is one `||` away
 * from being wrong, and wrong in the direction of looking fine.
 */
export function statusFor(
  counts: { rejected: number; truncated: boolean; failed: boolean },
): IngestionStatus {
  if (counts.failed) return 'failed';
  if (counts.rejected > 0 || counts.truncated) return 'partial';
  return 'success';
}

/**
 * One ingestion pass. Idempotent: running it twice links nothing twice, because R3's unique
 * index makes the second attempt a no-op (and the same index is what stops it resurrecting
 * anything a human unlinked).
 *
 * Never throws. A scheduled job that throws loses the record of why, and the record is the
 * deliverable here as much as the links are.
 */
export async function runBasecampTodoIngestion(
  trigger: IngestionTrigger = 'manual',
): Promise<IngestionRunResult> {
  const correlationId = randomUUID();
  const runId = await startRun(SOURCE_SYSTEM, trigger, correlationId);
  const t0 = Date.now();

  const base = {
    runId,
    correlationId,
    considered: 0,
    matched: 0,
    createdLinks: 0,
    alreadyLinked: 0,
    blockedByUnlink: 0,
    rejected: 0,
    truncated: false,
    skipped: {} as Record<string, number>,
    errorClass: null as string | null,
    errorSummary: null as string | null,
    unmatchedContainers: [] as IngestionPlan['unmatchedContainers'],
  };

  let plan: IngestionPlan;
  try {
    const [todos, map] = await Promise.all([readIngestibleTodos(), getEffectiveMap()]);
    plan = buildIngestionPlan(todos, map);
  } catch (err: any) {
    // Failure path 1. Nothing was linked and, crucially, the run row says so — which is what
    // makes every empty timeline downstream stop claiming to be a measured zero.
    const errorClass = err?.error_class || err?.name || 'Error';
    const result: IngestionRunResult = {
      ...base,
      status: 'failed',
      errorClass,
      errorSummary: String(err?.message || err).slice(0, 500),
    };
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'revenue-ingestion',
      event: 'basecamp_todo_ingestion_failed',
      correlation_id: correlationId,
      duration_ms: Date.now() - t0,
      outcome: 'failure',
      error_class: errorClass,
      context: { source_system: SOURCE_SYSTEM, trigger },
    }));
    await finishRun(runId, { ...result, skipped: {} });
    return result;
  }

  const attempt = plan.links.slice(0, MAX_LINKS_PER_RUN);
  const truncated = plan.links.length > attempt.length;

  let createdLinks = 0;
  let alreadyLinked = 0;
  let blockedByUnlink = 0;
  let rejected = 0;
  // Distinct rejection messages, capped. A run that refuses 200 links usually refuses them
  // for one reason, and 200 copies of one sentence is not a better error than one copy.
  const rejectionReasons = new Set<string>();

  for (const link of attempt) {
    try {
      const res = await linkEvidence(link);
      if (res.created) createdLinks += 1;
      else if (res.blockedByUnlink) blockedByUnlink += 1;  // failure path 3: correct refusal
      else alreadyLinked += 1;
    } catch (err: any) {
      // Failure path 2. Keep going; one bad declaration must not cost the rest.
      rejected += 1;
      if (rejectionReasons.size < 5) {
        const why = err instanceof EvidenceLinkRejected
          ? err.message
          : `${err?.name || 'Error'}: ${err?.message || err}`;
        rejectionReasons.add(why);
      }
    }
  }

  const status = statusFor({ rejected, truncated, failed: false });
  const skipped: Record<string, number> = { ...plan.skipped };
  if (truncated) skipped.cap_reached = plan.links.length - attempt.length;

  const result: IngestionRunResult = {
    ...base,
    status,
    considered: plan.coverage.considered,
    matched: plan.coverage.matched,
    createdLinks,
    alreadyLinked,
    blockedByUnlink,
    rejected,
    truncated,
    skipped,
    errorClass: rejected > 0 ? 'ValidationError' : null,
    errorSummary: rejected > 0 ? [...rejectionReasons].join(' | ').slice(0, 500) : null,
    unmatchedContainers: plan.unmatchedContainers,
  };

  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: rejected > 0 || truncated ? 'warn' : 'info',
    service: 'revenue-ingestion',
    event: 'basecamp_todo_ingestion_complete',
    correlation_id: correlationId,
    duration_ms: Date.now() - t0,
    outcome: status === 'success' ? 'success' : 'partial',
    context: {
      source_system: SOURCE_SYSTEM,
      trigger,
      considered: result.considered,
      matched: result.matched,
      created: createdLinks,
      already_linked: alreadyLinked,
      blocked_by_unlink: blockedByUnlink,
      rejected,
      truncated,
    },
  }));

  await finishRun(runId, result);
  return result;
}
