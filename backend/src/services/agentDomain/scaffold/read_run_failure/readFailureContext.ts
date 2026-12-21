/**
 * The reads behind read_run_failure, one reader per Failures-tab source (CC-20261221-wbaz).
 *
 * Every query here is a SELECT bounded by an indexed key (id, agent_id, job_name, component) and a
 * time window, and runs inside the caller's READ ONLY transaction (readOnlyReads.ts). The failure
 * itself is shaped by the Failures tab's own mappers (platformOperations/buildFailures.ts), so a
 * failure reads the same in the tool as on the tab Quincy labels from.
 *
 * WHAT "IN A ROW" MEANS PER SOURCE (said in `consecutive_basis` on every answer)
 *   agent_run       failed activity rows for the agent since its last success (or in the 30 days
 *                   before, if none). Some agents log several rows per run, so this counts rows.
 *   dead_letter     the dead-letter row's own consecutive_failures, as the job recorded it.
 *   campaign_error  not recorded: campaign errors have no run history to count against.
 */
import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../../../config/database';
import {
  agentRunErrorClass, fromAgentRun, fromCampaignError, fromDeadLetter,
} from '../../../platformOperations/buildFailures';
import type { FailureItem } from '../../../platformOperations/failuresTypes';
import { namesForTimer } from '../../../platformOperations/cronOverrideNames';

const DAY = 86_400_000;
export const CONTEXT_WINDOW_DAYS = 30;
export const SAME_JOB_WINDOW_DAYS = 7;
const RETRY_LOOKAHEAD_MS = DAY;
const RETRIES_CAP = 10;

export interface RunRef { id: string; at: string; result: string | null }

export interface FailureContext {
  job: string;
  last_success_before: RunRef | null;
  next_run_after: RunRef | null;
  retry_of: RunRef | null;
  retries: RunRef[];
  consecutive_failures: number | null;
  consecutive_basis: string;
  same_job_failures_7d: number;
  same_error_class_7d: number | null;
  /** Source-specific facts with no common slot (severity, campaign, retry_count, label...). */
  extra: Record<string, unknown>;
}

export type FailureReading =
  | { found: true; failure: FailureItem; context: FailureContext; read_rows: Record<string, string[]>; notes: string[] }
  | { found: false; reason: 'not_found' }
  | { found: false; reason: 'not_a_failure'; result: string | null };

type Row = Record<string, unknown>;

async function select(t: Transaction, sql: string, replacements: Record<string, unknown>): Promise<Row[]> {
  return sequelize.query<Row>(sql, { type: QueryTypes.SELECT, replacements, transaction: t });
}
async function countOf(t: Transaction, sql: string, replacements: Record<string, unknown>): Promise<number> {
  const rows = await select(t, sql, replacements);
  return Number(rows[0]?.n ?? 0);
}
const ref = (r: Row | undefined): RunRef | null => (r
  ? { id: String(r.id), at: new Date(r.created_at as string).toISOString(), result: (r.result as string | null) ?? null }
  : null);
const shift = (d: Date, ms: number) => new Date(d.getTime() + ms);

/** The agent's last success before `at` and its next activity after it, from the activity log. */
async function runNeighbours(t: Transaction, agentId: string, at: Date): Promise<{ before: Row | undefined; after: Row | undefined }> {
  const [before] = await select(t,
    `SELECT id, result, created_at FROM ai_agent_activity_logs
      WHERE agent_id = :agentId AND result = 'success' AND created_at < :at AND created_at >= :from
      ORDER BY created_at DESC LIMIT 1`,
    { agentId, at, from: shift(at, -CONTEXT_WINDOW_DAYS * DAY) });
  const [after] = await select(t,
    `SELECT id, result, created_at FROM ai_agent_activity_logs
      WHERE agent_id = :agentId AND created_at > :at AND created_at <= :to
      ORDER BY created_at ASC LIMIT 1`,
    { agentId, at, to: shift(at, CONTEXT_WINDOW_DAYS * DAY) });
  return { before, after };
}

export async function readAgentRunFailure(t: Transaction, id: string): Promise<FailureReading> {
  const [row] = await select(t,
    `SELECT l.id, l.agent_id, a.agent_name, l.action, l.reason, l.details, l.stack_trace, l.trace_id,
            l.retry_of, l.result, l.created_at, l.duration_ms
       FROM ai_agent_activity_logs l LEFT JOIN ai_agents a ON a.id = l.agent_id
      WHERE l.id = :id`, { id });
  if (!row) return { found: false, reason: 'not_found' };
  if (row.result !== 'failed') return { found: false, reason: 'not_a_failure', result: (row.result as string | null) ?? null };

  const at = new Date(row.created_at as string);
  const failure = fromAgentRun({
    id: String(row.id), agent_name: (row.agent_name as string | null) ?? null, action: (row.action as string | null) ?? null,
    reason: (row.reason as string | null) ?? null, details: row.details, stack_trace: (row.stack_trace as string | null) ?? null,
    trace_id: (row.trace_id as string | null) ?? null, created_at: at,
  });
  const errorClass = agentRunErrorClass(row.details);
  const agentId = (row.agent_id as string | null) ?? null;
  const notes: string[] = [];
  const read: Record<string, string[]> = { ai_agent_activity_logs: [String(row.id)] };
  const empty: FailureContext = {
    job: failure.job, last_success_before: null, next_run_after: null, retry_of: null, retries: [], consecutive_failures: null,
    consecutive_basis: 'The failed row has no agent, so there is no run history to count against.', same_job_failures_7d: 0,
    same_error_class_7d: null, extra: { action: row.action ?? null, duration_ms: row.duration_ms ?? null },
  };
  if (!agentId) { notes.push('The failed row is not linked to an agent, so its context could not be read.'); return { found: true, failure, context: empty, read_rows: read, notes }; }

  const { before, after } = await runNeighbours(t, agentId, at);
  const retryOf = row.retry_of
    ? (await select(t, 'SELECT id, result, created_at FROM ai_agent_activity_logs WHERE id = :rid', { rid: row.retry_of }))[0]
    : undefined;
  const retries = await select(t,
    `SELECT id, result, created_at FROM ai_agent_activity_logs
      WHERE agent_id = :agentId AND retry_of = :id AND created_at >= :at AND created_at <= :to
      ORDER BY created_at ASC LIMIT ${RETRIES_CAP}`,
    { agentId, id, at, to: shift(at, RETRY_LOOKAHEAD_MS) });
  const since = before ? new Date(before.created_at as string) : shift(at, -CONTEXT_WINDOW_DAYS * DAY);
  const consecutive = await countOf(t,
    `SELECT COUNT(*) AS n FROM ai_agent_activity_logs
      WHERE agent_id = :agentId AND result = 'failed' AND created_at > :since AND created_at <= :at`, { agentId, since, at });
  const weekFrom = shift(at, -SAME_JOB_WINDOW_DAYS * DAY);
  const sameJob = await countOf(t,
    `SELECT COUNT(*) AS n FROM ai_agent_activity_logs
      WHERE agent_id = :agentId AND result = 'failed' AND created_at >= :weekFrom AND created_at <= :at`, { agentId, weekFrom, at });
  const sameClass = errorClass === null ? null : await countOf(t,
    `SELECT COUNT(*) AS n FROM ai_agent_activity_logs
      WHERE agent_id = :agentId AND result = 'failed' AND created_at >= :weekFrom AND created_at <= :at
        AND (details->>'error_class' = :c OR details->>'errorClass' = :c)`, { agentId, weekFrom, at, c: errorClass });

  for (const r of [before, after, retryOf, ...retries]) if (r) read.ai_agent_activity_logs.push(String(r.id));
  if (errorClass === null) notes.push('The run recorded no error class, so same_error_class_7d is not counted.');
  return {
    found: true, failure, read_rows: read, notes,
    context: {
      job: failure.job, last_success_before: ref(before), next_run_after: ref(after), retry_of: ref(retryOf),
      retries: retries.map((r) => ref(r) as RunRef), consecutive_failures: consecutive,
      consecutive_basis: before
        ? 'Failed activity rows for this agent since its last success. Some agents log several rows per run, so this counts rows, not runs.'
        : `Failed activity rows for this agent in the ${CONTEXT_WINDOW_DAYS} days before; no success was recorded in that window.`,
      same_job_failures_7d: sameJob, same_error_class_7d: sameClass,
      extra: { action: row.action ?? null, duration_ms: row.duration_ms ?? null },
    },
  };
}

export async function readDeadLetterFailure(t: Transaction, id: string): Promise<FailureReading> {
  const [row] = await select(t,
    `SELECT id, job_name, label, error_message, error_class, error_stack, consecutive_failures, resolved, resolved_at, created_at
       FROM dead_letter_jobs WHERE id = :id`, { id });
  if (!row) return { found: false, reason: 'not_found' };
  const at = new Date(row.created_at as string);
  const job = String(row.job_name);
  const failure = fromDeadLetter({
    id: String(row.id), job_name: job, label: (row.label as string | null) ?? null, error_message: String(row.error_message ?? ''),
    error_class: String(row.error_class ?? ''), error_stack: (row.error_stack as string | null) ?? null,
    consecutive_failures: Number(row.consecutive_failures ?? 0), resolved: Boolean(row.resolved), created_at: at,
  });
  const weekFrom = shift(at, -SAME_JOB_WINDOW_DAYS * DAY);
  const sameJob = await countOf(t, 'SELECT COUNT(*) AS n FROM dead_letter_jobs WHERE job_name = :job AND created_at >= :weekFrom AND created_at <= :at', { job, weekFrom, at });
  const sameClass = row.error_class ? await countOf(t,
    'SELECT COUNT(*) AS n FROM dead_letter_jobs WHERE job_name = :job AND error_class = :c AND created_at >= :weekFrom AND created_at <= :at',
    { job, c: row.error_class, weekFrom, at }) : null;
  const notes = ['A dead-letter row is a job that used up its retries, so there are no further retries to list.'];
  const read: Record<string, string[]> = { dead_letter_jobs: [String(row.id)] };
  const agents = await select(t, 'SELECT id FROM ai_agents WHERE agent_name IN (:names) LIMIT 2', { names: namesForTimer(job) });
  let before: Row | undefined; let after: Row | undefined;
  if (agents.length === 1) {
    ({ before, after } = await runNeighbours(t, String(agents[0].id), at));
    read.ai_agents = [String(agents[0].id)];
    read.ai_agent_activity_logs = [before, after].filter(Boolean).map((r) => String((r as Row).id));
  } else {
    notes.push(agents.length ? `More than one registry row is named ${job}, so no single run history was read.` : `No registry row is named ${job}, so there is no run history to place this failure in.`);
  }
  return {
    found: true, failure, read_rows: read, notes,
    context: {
      job, last_success_before: ref(before), next_run_after: ref(after), retry_of: null, retries: [],
      consecutive_failures: Number(row.consecutive_failures ?? 0), consecutive_basis: 'The dead-letter row\'s own consecutive_failures, as the job recorded it.',
      same_job_failures_7d: sameJob, same_error_class_7d: sameClass,
      extra: { label: row.label ?? null, resolved: Boolean(row.resolved), resolved_at: row.resolved_at ? new Date(row.resolved_at as string).toISOString() : null },
    },
  };
}

export async function readCampaignErrorFailure(t: Transaction, id: string): Promise<FailureReading> {
  const [row] = await select(t,
    `SELECT e.id, e.campaign_id, c.name AS campaign_name, e.component, e.severity, e.error_message, e.stack_trace,
            e.resolved, e.resolved_at, e.retry_count, e.last_retry_at, e.repair_attempt_id, e.created_at
       FROM campaign_errors e LEFT JOIN campaigns c ON c.id = e.campaign_id
      WHERE e.id = :id`, { id });
  if (!row) return { found: false, reason: 'not_found' };
  const at = new Date(row.created_at as string);
  const component = String(row.component);
  const failure = fromCampaignError({
    id: String(row.id), component, campaign_name: (row.campaign_name as string | null) ?? null, severity: (row.severity as string | null) ?? null,
    error_message: String(row.error_message ?? ''), stack_trace: (row.stack_trace as string | null) ?? null, resolved: Boolean(row.resolved), created_at: at,
  });
  const weekFrom = shift(at, -SAME_JOB_WINDOW_DAYS * DAY);
  const sameJob = await countOf(t, 'SELECT COUNT(*) AS n FROM campaign_errors WHERE component = :component AND created_at >= :weekFrom AND created_at <= :at', { component, weekFrom, at });
  const sameMessage = await countOf(t,
    'SELECT COUNT(*) AS n FROM campaign_errors WHERE component = :component AND error_message = :m AND created_at >= :weekFrom AND created_at <= :at',
    { component, m: row.error_message ?? '', weekFrom, at });
  return {
    found: true, failure, read_rows: { campaign_errors: [String(row.id)] },
    notes: ['Campaign errors have no run history or error class, so last success, next run, in-a-row and same-class counts are not available; same_message_7d counts the identical message instead.'],
    context: {
      job: component, last_success_before: null, next_run_after: null, retry_of: null, retries: [],
      consecutive_failures: null, consecutive_basis: 'Not recorded for campaign errors.',
      same_job_failures_7d: sameJob, same_error_class_7d: null,
      extra: {
        campaign: row.campaign_name ?? null, campaign_id: row.campaign_id ?? null, severity: row.severity ?? null, same_message_7d: sameMessage,
        retry_count: row.retry_count === null || row.retry_count === undefined ? null : Number(row.retry_count),
        last_retry_at: row.last_retry_at ? new Date(row.last_retry_at as string).toISOString() : null,
        repair_attempt_id: row.repair_attempt_id ?? null, resolved: Boolean(row.resolved),
        resolved_at: row.resolved_at ? new Date(row.resolved_at as string).toISOString() : null,
      },
    },
  };
}
