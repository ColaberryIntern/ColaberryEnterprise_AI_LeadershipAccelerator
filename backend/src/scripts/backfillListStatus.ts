/**
 * Backfill `student_task_lists.status` from the tasks each list actually holds.
 *
 * WHY THIS EXISTS (RI-7)
 * The value is hardcoded `not_started` at all six creation sites and, until this change, was never
 * recomputed anywhere -- so all 640 rows read `not_started` regardless of the work under them. The
 * helper in `services/projects/listStatus.ts` keeps every list honest from now ON; this repairs
 * what is already there. It is the same `deriveListStatus` on both sides, deliberately: a backfill
 * that computed the value its own way would drift from the live path on the first change to either.
 *
 * DRY RUN BY DEFAULT. It reads, prints exactly what it would change, and exits. Writing takes an
 * explicit `--apply`, and `--apply` additionally requires `--i-know-this-writes` so that a copied
 * command line cannot write by accident. There is NO environment assertion beyond that: it runs
 * against whatever database `config/database` is pointed at, and an earlier version of this comment
 * claimed a check that does not exist. The operator chooses the environment; the two flags are what
 * make choosing it deliberate.
 *
 * BEFORE IT WRITES ANYTHING it dumps every prior `(id, status)` pair to a JSON file and prints the
 * path. That file plus the restore query it prints is the undo -- the 640-row write does NOT revert
 * with the commit, so the undo has to exist outside git.
 *
 * IDEMPOTENT. It writes only rows whose derived status differs from the stored one, so a second run
 * changes nothing and reports zero changes. Re-running it is safe by construction, not by luck.
 *
 * Usage (inside the backend container):
 *   node /app/dist/scripts/backfillListStatus.js                                  # dry run
 *   node /app/dist/scripts/backfillListStatus.js --json                            # dry run, JSON
 *   node /app/dist/scripts/backfillListStatus.js --apply --i-know-this-writes      # writes
 *
 * Exit codes: 0 = finished (dry run, or applied), 1 = nothing written because a guard refused,
 * 2 = could not run (no database, query failed). A dry run that finds changes still exits 0 --
 * finding work to do is this script's job, not a failure.
 *
 * Written in TypeScript, not plain JS: backend/tsconfig.json has no `allowJs`, so a .js file under
 * src/scripts never reaches dist/ and cannot be run in the container at all.
 */
import { sequelize } from '../config/database';
import { deriveListStatus, TaskStatusLike } from '../services/projects/listStatus';
import type { TaskListStatus } from '../models/StudentTaskList';
import * as fs from 'fs';
import * as path from 'path';

/**
 * PURE -- what a given command line is allowed to do.
 *
 * This was three module-level constants read off `process.argv` at import time, which made the
 * three safety guards structurally untestable: a mutation that DELETED the `--i-know-this-writes`
 * requirement, or the dry-run default, left the suite green. Those are the two guards standing
 * between a copied command line and 640 production rows, so they are a decision this function
 * returns and a test can assert, not an `if` buried in an async main nobody can call.
 *
 * `write` is the only value that permits an UPDATE. Everything else reads and prints.
 */
export function decideBackfillAction(argv: string[]): {
  asJson: boolean;
  action: 'dry_run' | 'refused' | 'write';
  exitCode: number | null;
  message: string | null;
} {
  const args = Array.isArray(argv) ? argv : [];
  const asJson = args.includes('--json');
  const wantsApply = args.includes('--apply');
  const confirmed = args.includes('--i-know-this-writes');

  // Dry run is the DEFAULT, not a flag. A run with no arguments must never write.
  if (!wantsApply) return { asJson, action: 'dry_run', exitCode: 0, message: null };
  // --apply alone is refused on purpose: writing takes two deliberate acts.
  if (!confirmed) {
    return {
      asJson, action: 'refused', exitCode: 1,
      message: 'Refusing to write: --apply also requires --i-know-this-writes.',
    };
  }
  return { asJson, action: 'write', exitCode: null, message: null };
}

/**
 * Everything `main` touches outside itself, injectable so the write path can be tested without a
 * database and without writing a file. Defaults are the real ones.
 */
export interface BackfillDeps {
  argv?: string[];
  query?: (sql: string, opts?: Record<string, unknown>) => Promise<any>;
  writeFile?: (filePath: string, data: string) => void;
  log?: (line: string) => void;
  error?: (line: string) => void;
}

export interface ListRow {
  id: string;
  status: string | null;
  project_id?: string | null;
  cluster?: string | null;
}

export interface TaskRow {
  task_list_id: string | null;
  status: string | null;
}

export interface PlannedChange {
  id: string;
  from: string;
  to: TaskListStatus;
  project_id: string | null;
  cluster: string | null;
  task_count: number;
}

export interface BackfillPlan {
  changes: PlannedChange[];
  /** Lists already correct -- the number that matters for proving idempotency. */
  unchanged: number;
  total: number;
  /** How many lists would end up in each status, for the before/after summary. */
  after: Record<string, number>;
  before: Record<string, number>;
}

function tally(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  values.forEach((v) => { out[v] = (out[v] || 0) + 1; });
  return out;
}

/**
 * PURE -- what this run would change, given the rows. No I/O, so the decision and the
 * idempotency claim are both unit-testable without a database.
 *
 * Tasks are matched to lists by `task_list_id`. A task with a null `task_list_id` belongs to no
 * list and is ignored: several creation paths write `project_id` only, and that is legitimate, not
 * a data error to repair here.
 */
export function planBackfill(lists: ListRow[], tasks: TaskRow[]): BackfillPlan {
  const byList = new Map<string, TaskStatusLike[]>();
  (Array.isArray(tasks) ? tasks : []).forEach((t) => {
    const key = t?.task_list_id == null ? '' : String(t.task_list_id);
    if (!key) return;
    const bucket = byList.get(key);
    if (bucket) bucket.push({ status: t.status });
    else byList.set(key, [{ status: t.status }]);
  });

  const changes: PlannedChange[] = [];
  const beforeValues: string[] = [];
  const afterValues: string[] = [];
  let unchanged = 0;

  (Array.isArray(lists) ? lists : []).forEach((l) => {
    if (!l || l.id == null) return;
    const id = String(l.id);
    const own = byList.get(id) || [];
    const next = deriveListStatus(own);
    const from = String(l.status ?? 'not_started');
    beforeValues.push(from);
    afterValues.push(next);
    if (from === next) { unchanged++; return; }
    changes.push({
      id,
      from,
      to: next,
      project_id: l.project_id == null ? null : String(l.project_id),
      cluster: l.cluster == null ? null : String(l.cluster),
      task_count: own.length,
    });
  });

  return {
    changes,
    unchanged,
    total: beforeValues.length,
    before: tally(beforeValues),
    after: tally(afterValues),
  };
}

/** PURE -- the human-readable report, separated so the formatting is testable. */
export function formatPlan(plan: BackfillPlan, applied: boolean): string {
  const lines: string[] = [];
  lines.push(`${plan.total} task list(s) examined.`);
  lines.push(`  before: ${JSON.stringify(plan.before)}`);
  lines.push(`  after:  ${JSON.stringify(plan.after)}`);
  lines.push(`  ${plan.changes.length} would change, ${plan.unchanged} already correct.`);
  if (!plan.changes.length) {
    lines.push('');
    lines.push('Nothing to do. (A second run reports exactly this -- that is the idempotency check.)');
    return lines.join('\n');
  }
  lines.push('');
  lines.push(applied ? 'APPLIED:' : 'DRY RUN -- nothing was written. Re-run with --apply --i-know-this-writes to write.');
  lines.push('');
  plan.changes.slice(0, 50).forEach((c) => {
    lines.push(`  ${c.id}  ${c.from} -> ${c.to}   (${c.task_count} task(s), cluster ${c.cluster ?? '(none)'})`);
  });
  if (plan.changes.length > 50) lines.push(`  ... and ${plan.changes.length - 50} more`);
  return lines.join('\n');
}

function logEvent(event: string, outcome: string, context: Record<string, unknown>): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: outcome === 'failure' ? 'error' : 'info',
    service: 'projects-backfill',
    event,
    outcome,
    context,
  }));
}

export async function main(deps: BackfillDeps = {}): Promise<number> {
  const query = deps.query ?? ((sql: string, opts?: Record<string, unknown>) => sequelize.query(sql, opts as any));
  const writeFile = deps.writeFile ?? ((f: string, d: string) => fs.writeFileSync(f, d, 'utf8'));
  const log = deps.log ?? ((l: string) => console.log(l));
  const err = deps.error ?? ((l: string) => console.error(l));
  const decision = decideBackfillAction(deps.argv ?? process.argv.slice(2));
  const { asJson } = decision;

  let lists: ListRow[];
  let tasks: TaskRow[];
  try {
    const [l] = await query(
      'SELECT id, status, project_id, cluster FROM student_task_lists ORDER BY created_at ASC',
    );
    const [t] = await query('SELECT task_list_id, status FROM student_tasks');
    lists = l as ListRow[];
    tasks = t as TaskRow[];
  } catch (e: any) {
    logEvent('list_status_backfill_failed', 'failure', {
      error_class: e?.name || 'Error', reason: e?.message || 'unknown',
    });
    return 2;
  }

  const plan = planBackfill(lists, tasks);

  if (decision.action === 'dry_run') {
    if (asJson) log(JSON.stringify(plan, null, 2));
    else log(formatPlan(plan, false));
    return decision.exitCode as number;
  }
  if (decision.action === 'refused') {
    err(decision.message as string);
    return decision.exitCode as number;
  }
  if (!plan.changes.length) {
    log(formatPlan(plan, false));
    return 0;
  }

  // The undo, written BEFORE the first write. The 640-row change does not revert with the commit,
  // so if this file does not exist there is no undo at all.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dumpPath = path.join(process.cwd(), `list-status-backfill-${stamp}.json`);
  try {
    writeFile(dumpPath, JSON.stringify({
      taken_at: new Date().toISOString(),
      note: 'Prior (id, status) for every list this run is about to change. This is the undo.',
      prior: plan.changes.map((c) => ({ id: c.id, status: c.from })),
    }, null, 2));
  } catch (e: any) {
    err(`Refusing to write: could not save the undo file (${e?.message || 'unknown'}).`);
    return 1;
  }
  log(`Undo written to ${dumpPath}`);
  log('To restore, for each entry:  UPDATE student_task_lists SET status = \'<status>\' WHERE id = \'<id>\';');

  let written = 0;
  for (const c of plan.changes) {
    try {
      await query(
        'UPDATE student_task_lists SET status = :status, updated_at = NOW() WHERE id = :id',
        { replacements: { status: c.to, id: c.id } },
      );
      written++;
    } catch (e: any) {
      // One bad row does not abandon the other 639. Every list is independent, and the undo file
      // already covers whatever did land.
      logEvent('list_status_backfill_row_failed', 'failure', {
        list_id: c.id, error_class: e?.name || 'Error', reason: e?.message || 'unknown',
      });
    }
  }

  log(formatPlan(plan, true));
  logEvent('list_status_backfill_applied', written === plan.changes.length ? 'success' : 'partial', {
    examined: plan.total, planned: plan.changes.length, written, undo_file: dumpPath,
  });
  return 0;
}

/* istanbul ignore next -- entry point; the pure functions above are what the tests cover. */
if (require.main === module) {
  main()
    .then(async (code) => { await sequelize.close().catch(() => {}); process.exit(code); })
    .catch(async (e) => {
      console.error(e);
      await sequelize.close().catch(() => {});
      process.exit(2);
    });
}
