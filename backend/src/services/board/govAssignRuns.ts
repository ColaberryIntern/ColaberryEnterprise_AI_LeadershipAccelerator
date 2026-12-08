/**
 * govAssignRuns (GV1.4): one background run per gov-bid assignment, so SYNAPSE can start it with one request and poll.
 *
 * An assignment takes 2 to 6 minutes (spec + materialize), longer than a request should hang. startAssignRun records a
 * run and works it in this process; getAssignRun reads it back.
 *
 * Idempotency: a partial unique index allows ONE running run per bid key, so a double click, a retry or two approvers
 * pressing at once get the SAME run id back. A finished run never blocks a new one, and a new one is safe because the
 * planner reads fresh state (an assigned bid plans zero steps: "Already assigned ... Nothing changed").
 * Failure: a run that throws is saved as failed with its error class. A process that dies mid-run leaves the row running;
 * any run older than STALE_MINUTES is failed as Timeout before a new one is claimed, so a dead run never blocks the bid.
 * Table: additive and lazy (CREATE TABLE IF NOT EXISTS on first use), read by nothing else.
 */
import { QueryTypes } from 'sequelize';
import { classify, runAssign, type AssignOutput } from './govAssignServer';

export const STALE_MINUTES = 12;
export type RunStatus = 'running' | 'done' | 'failed';
export interface AssignRun {
  id: string; key: string; assignee: string; actor: string; status: RunStatus;
  result: AssignOutput | null; errorClass: string | null; error: string | null; createdAt: string; finishedAt: string | null;
}

let ready: Promise<void> | null = null;
async function db() {
  const { sequelize } = await import('../../config/database');
  if (!ready) {
    ready = (async () => {
      await sequelize.query(`CREATE TABLE IF NOT EXISTS gov_assign_runs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text NOT NULL, assignee uuid NOT NULL, actor text NOT NULL,
        status text NOT NULL DEFAULT 'running', result_json jsonb, error_class text, error text,
        created_at timestamptz NOT NULL DEFAULT NOW(), updated_at timestamptz NOT NULL DEFAULT NOW(), finished_at timestamptz)`);
      await sequelize.query(`CREATE UNIQUE INDEX IF NOT EXISTS gov_assign_runs_one_running ON gov_assign_runs (key) WHERE status = 'running'`);
    })().catch((err) => { ready = null; throw err; });
  }
  await ready;
  return sequelize;
}

function toRun(r: any): AssignRun {
  return { id: String(r.id), key: String(r.key), assignee: String(r.assignee), actor: String(r.actor), status: r.status,
    result: r.result_json ?? null, errorClass: r.error_class ?? null, error: r.error ?? null,
    createdAt: new Date(r.created_at).toISOString(), finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null };
}

function log(level: 'info' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'gov-assign', event,
    outcome: level === 'error' ? 'failure' : 'success', ...(errorClass ? { error_class: errorClass } : {}), context }));
}

type Runner = (v: { key: string; assignee: string; actor: string; runId: string }) => Promise<AssignOutput>;

/** Claim (or join) the bid's running run and work it in the background. Returns the run and whether it is new. */
export async function startAssignRun(input: { key: string; assignee: string; actor: string }, runner: Runner = runAssign): Promise<{ run: AssignRun; started: boolean }> {
  const s = await db();
  await s.query(`UPDATE gov_assign_runs SET status = 'failed', error_class = 'Timeout', error = 'The run stopped without finishing; start it again.',
      finished_at = NOW(), updated_at = NOW() WHERE key = :key AND status = 'running' AND updated_at < NOW() - make_interval(mins => :stale)`,
    { replacements: { key: input.key, stale: STALE_MINUTES } });
  const inserted: any[] = await s.query(`INSERT INTO gov_assign_runs (key, assignee, actor) VALUES (:key, :assignee, :actor)
      ON CONFLICT (key) WHERE status = 'running' DO NOTHING RETURNING *`,
    { replacements: { key: input.key, assignee: input.assignee.toLowerCase(), actor: input.actor.toLowerCase() }, type: QueryTypes.SELECT });
  if (!inserted[0]) {
    const running: any[] = await s.query(`SELECT * FROM gov_assign_runs WHERE key = :key AND status = 'running' LIMIT 1`,
      { replacements: { key: input.key }, type: QueryTypes.SELECT });
    if (running[0]) return { run: toRun(running[0]), started: false };
    throw new Error('Could not claim or find the assignment run.');
  }
  const run = toRun(inserted[0]);
  void work(run, runner);
  return { run, started: true };
}

async function work(run: AssignRun, runner: Runner): Promise<void> {
  const s = await db();
  try {
    const out = await runner({ key: run.key, assignee: run.assignee, actor: run.actor, runId: run.id });
    await s.query(`UPDATE gov_assign_runs SET status = 'done', result_json = CAST(:r AS jsonb), finished_at = NOW(), updated_at = NOW() WHERE id = :id`,
      { replacements: { id: run.id, r: JSON.stringify(out) } });
    log('info', 'gov_assign_run_done', { run_id: run.id, key: run.key, blocked: out.blocked?.reason ?? null });
  } catch (err) {
    const cls = classify(err);
    log('error', 'gov_assign_run_failed', { run_id: run.id, key: run.key, message: String((err as Error)?.message).slice(0, 300) }, cls);
    try {
      await s.query(`UPDATE gov_assign_runs SET status = 'failed', error_class = :c, error = :e, finished_at = NOW(), updated_at = NOW() WHERE id = :id`,
        { replacements: { id: run.id, c: cls, e: String((err as Error)?.message || 'failed').slice(0, 500) } });
    } catch (saveErr) {
      // The row stays running; the stale sweep in startAssignRun fails it on the next start.
      log('error', 'gov_assign_run_save_failed', { run_id: run.id, message: String((saveErr as Error)?.message).slice(0, 200) }, classify(saveErr));
    }
  }
}

export async function getAssignRun(id: string): Promise<AssignRun | null> {
  const s = await db();
  const rows: any[] = await s.query(`SELECT * FROM gov_assign_runs WHERE id = :id LIMIT 1`, { replacements: { id }, type: QueryTypes.SELECT });
  return rows[0] ? toRun(rows[0]) : null;
}

/** Tests only. */
export function resetAssignRunsSchema(): void { ready = null; }
