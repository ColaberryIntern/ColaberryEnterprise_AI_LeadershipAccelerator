/**
 * RI-7 -- the backfill's pure core.
 *
 * The script needs a database; the decision it makes does not, so the decision is extracted and
 * tested here. Two properties matter more than the rest:
 *
 *   IDEMPOTENCY -- applied to already-correct rows it plans zero changes, so a second run is safe
 *   by construction rather than by luck. This is the property that makes it rerunnable in
 *   production at all.
 *
 *   AGREEMENT WITH THE LIVE PATH -- it calls the same `deriveListStatus` the five transition sites
 *   call. A backfill that computed the value its own way would drift from the live path on the
 *   first change to either, and the drift would be invisible.
 */
import { planBackfill, formatPlan, decideBackfillAction, main, ListRow, TaskRow } from '../backfillListStatus';

const list = (id: string, status: string, over: Partial<ListRow> = {}): ListRow => ({
  id, status, project_id: 'proj-1', cluster: `cluster-${id}`, ...over,
});
const task = (task_list_id: string | null, status: string): TaskRow => ({ task_list_id, status });

describe('planBackfill', () => {
  it('plans the repair RI-7 exists for: a list stuck at not_started over finished work', () => {
    const plan = planBackfill(
      [list('l1', 'not_started')],
      [task('l1', 'complete'), task('l1', 'complete')],
    );
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({ id: 'l1', from: 'not_started', to: 'complete', task_count: 2 });
    expect(plan.unchanged).toBe(0);
    expect(plan.total).toBe(1);
  });

  it('IS IDEMPOTENT: already-correct rows plan zero changes', () => {
    // Exactly the state the second run sees. Nothing to do, and it must say so rather than
    // rewriting the same values.
    const plan = planBackfill(
      [list('l1', 'complete'), list('l2', 'in_progress'), list('l3', 'not_started')],
      [
        task('l1', 'complete'),
        task('l2', 'complete'), task('l2', 'not_started'),
        task('l3', 'not_started'),
      ],
    );
    expect(plan.changes).toEqual([]);
    expect(plan.unchanged).toBe(3);
  });

  it('scopes tasks to their own list, never to the project', () => {
    // The bug this guards: bucketing by project would make every list in a project read the same
    // status, which looks plausible on a one-list project and is wrong on every other.
    const plan = planBackfill(
      [list('l1', 'not_started'), list('l2', 'not_started')],
      [task('l1', 'complete'), task('l2', 'not_started')],
    );
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0].id).toBe('l1');
    expect(plan.unchanged).toBe(1);
  });

  it('ignores tasks that belong to NO list rather than attributing them somewhere', () => {
    // Legitimate data: several creation paths write project_id only. Such a task must not be
    // counted toward any list, or a list reads as started because of work filed outside it.
    const plan = planBackfill(
      [list('l1', 'not_started')],
      [task(null, 'complete'), task(undefined as any, 'complete'), task('l1', 'not_started')],
    );
    expect(plan.changes).toEqual([]);
    expect(plan.unchanged).toBe(1);
  });

  it('reads a list with no tasks as not_started, and leaves it alone', () => {
    const plan = planBackfill([list('l1', 'not_started')], []);
    expect(plan.changes).toEqual([]);
    expect(plan.unchanged).toBe(1);
  });

  it('flattens blocked the same way the live path does', () => {
    // Same function on both sides -- this test exists to catch a future edit that gives the
    // backfill its own opinion.
    const plan = planBackfill([list('l1', 'not_started')], [task('l1', 'blocked')]);
    expect(plan.changes[0]).toMatchObject({ from: 'not_started', to: 'in_progress' });
  });

  it('reports a before/after tally that accounts for every list', () => {
    const plan = planBackfill(
      [list('l1', 'not_started'), list('l2', 'not_started'), list('l3', 'not_started')],
      [task('l1', 'complete'), task('l2', 'in_progress')],
    );
    expect(plan.before).toEqual({ not_started: 3 });
    expect(plan.after).toEqual({ complete: 1, in_progress: 1, not_started: 1 });
    // The tallies must sum to the total, or the summary is lying about scope.
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    expect(sum(plan.before)).toBe(plan.total);
    expect(sum(plan.after)).toBe(plan.total);
    expect(plan.changes.length + plan.unchanged).toBe(plan.total);
  });

  it('survives malformed rows rather than abandoning the other 639', () => {
    const plan = planBackfill(
      [list('l1', 'not_started'), null as any, { id: null } as any, undefined as any],
      [task('l1', 'complete'), null as any, undefined as any],
    );
    expect(plan.total).toBe(1);
    expect(plan.changes).toHaveLength(1);
    expect(() => planBackfill(null as any, null as any)).not.toThrow();
    expect(planBackfill(null as any, null as any).total).toBe(0);
  });

  it('treats a null stored status as the column default', () => {
    const plan = planBackfill([list('l1', null as any)], [task('l1', 'not_started')]);
    expect(plan.changes).toEqual([]);
    expect(plan.before).toEqual({ not_started: 1 });
  });
});

describe('formatPlan', () => {
  it('says plainly that it wrote nothing, and names the flag that would', () => {
    const plan = planBackfill([list('l1', 'not_started')], [task('l1', 'complete')]);
    const dry = formatPlan(plan, false);
    expect(dry).toContain('DRY RUN');
    expect(dry).toContain('nothing was written');
    expect(dry).toContain('--apply --i-know-this-writes');
    expect(dry).toContain('l1  not_started -> complete');
    // Scope has to be visible, not inferred.
    expect(dry).toContain('1 task list(s) examined');
    expect(dry).toContain('1 would change, 0 already correct');
  });

  it('does NOT claim a dry run wrote anything, and does not claim an applied run was dry', () => {
    const plan = planBackfill([list('l1', 'not_started')], [task('l1', 'complete')]);
    expect(formatPlan(plan, false)).not.toContain('APPLIED');
    const applied = formatPlan(plan, true);
    expect(applied).toContain('APPLIED');
    expect(applied).not.toContain('DRY RUN');
  });

  it('names the second run as the idempotency check, so the operator knows what to expect', () => {
    const plan = planBackfill([list('l1', 'complete')], [task('l1', 'complete')]);
    const text = formatPlan(plan, false);
    expect(text).toContain('Nothing to do');
    expect(text).toContain('idempotency');
  });

  it('truncates a long change list but says how many it held back', () => {
    const lists = Array.from({ length: 60 }, (_, i) => list(`l${i}`, 'not_started'));
    const tasks = lists.map((l) => task(l.id, 'complete'));
    const text = formatPlan(planBackfill(lists, tasks), false);
    expect(text).toContain('60 would change');
    expect(text).toContain('and 10 more');
  });
});

/**
 * THE SAFETY GUARDS, which were untested until a verifier proved it.
 *
 * Three mutations survived the original suite: deleting the `--i-know-this-writes` requirement,
 * deleting the dry-run default, and skipping the undo-file write. All three passed 13/13 green.
 * Each one stands between a copied command line and 640 production rows, so "the behavior is
 * correct today, I ran it by hand" was not good enough -- nothing stopped a later edit from
 * removing a guard silently.
 *
 * What changed to make them testable: the flags were module-level constants read off
 * `process.argv` at import time. They are now a pure `decideBackfillAction(argv)`, and `main`
 * takes its database, filesystem and console as injectable dependencies. These tests assert the
 * guards and the ORDERING -- the undo file must be on disk before the first UPDATE, because the
 * write does not revert with the commit.
 */
describe('decideBackfillAction -- the guards, as a decision', () => {
  it('DRY RUNS by default: no arguments can never write', () => {
    expect(decideBackfillAction([])).toEqual({ asJson: false, action: 'dry_run', exitCode: 0, message: null });
    expect(decideBackfillAction(['--json']).action).toBe('dry_run');
    expect(decideBackfillAction(['--json']).asJson).toBe(true);
  });

  it('REFUSES --apply on its own, and says which flag is missing', () => {
    const d = decideBackfillAction(['--apply']);
    expect(d.action).toBe('refused');
    expect(d.exitCode).toBe(1);
    expect(d.message).toContain('--i-know-this-writes');
  });

  it('writes ONLY with both flags present', () => {
    expect(decideBackfillAction(['--apply', '--i-know-this-writes']).action).toBe('write');
    // Order must not matter -- an operator retyping the line should not get a silent dry run.
    expect(decideBackfillAction(['--i-know-this-writes', '--apply']).action).toBe('write');
  });

  it('does not treat the confirmation flag ALONE as permission to write', () => {
    // The dangerous asymmetry: the scary-sounding flag must not be the one that unlocks writing.
    expect(decideBackfillAction(['--i-know-this-writes']).action).toBe('dry_run');
  });

  it('ignores unrelated and malformed arguments rather than guessing', () => {
    expect(decideBackfillAction(['--apply-all']).action).toBe('dry_run');
    expect(decideBackfillAction(['apply']).action).toBe('dry_run');
    expect(decideBackfillAction(['--APPLY', '--i-know-this-writes']).action).toBe('dry_run');
    expect(decideBackfillAction(null as any).action).toBe('dry_run');
  });
});

describe('main -- what actually reaches the database', () => {
  /** A fixture where exactly one list is wrong: l1 should become complete, l2 is already right. */
  const rows: Record<string, any[]> = {
    lists: [
      { id: 'l1', status: 'not_started', project_id: 'p1', cluster: 'c1' },
      { id: 'l2', status: 'in_progress', project_id: 'p1', cluster: 'c2' },
    ],
    tasks: [
      { task_list_id: 'l1', status: 'complete' },
      { task_list_id: 'l2', status: 'complete' },
      { task_list_id: 'l2', status: 'not_started' },
    ],
  };

  /** Records every database statement and file write IN ORDER, so sequencing is observable. */
  function harness(argv: string[]) {
    const trace: string[] = [];
    const updates: Array<Record<string, unknown>> = [];
    const files: Array<[string, string]> = [];
    const deps = {
      argv,
      query: async (sql: string, opts?: Record<string, unknown>) => {
        if (/^SELECT id, status, project_id/.test(sql)) { trace.push('select:lists'); return [rows.lists, []]; }
        if (/^SELECT task_list_id/.test(sql)) { trace.push('select:tasks'); return [rows.tasks, []]; }
        if (/^UPDATE student_task_lists/.test(sql)) {
          trace.push('update');
          updates.push((opts as any).replacements);
          return [[], []];
        }
        trace.push(`unexpected:${sql.slice(0, 20)}`);
        return [[], []];
      },
      writeFile: (f: string, d: string) => { trace.push('undo-file'); files.push([f, d]); },
      log: () => {},
      error: () => {},
    };
    return { deps, trace, updates, files };
  }

  it('A BARE RUN ISSUES NO UPDATE AND WRITES NO FILE', async () => {
    const h = harness([]);
    await expect(main(h.deps)).resolves.toBe(0);
    expect(h.trace).toEqual(['select:lists', 'select:tasks']);
    expect(h.updates).toEqual([]);
    expect(h.files).toEqual([]);
  });

  it('--apply ALONE issues no UPDATE and exits 1', async () => {
    const h = harness(['--apply']);
    await expect(main(h.deps)).resolves.toBe(1);
    expect(h.trace).toEqual(['select:lists', 'select:tasks']);
    expect(h.updates).toEqual([]);
    expect(h.files).toEqual([]);
  });

  it('writes the UNDO FILE BEFORE the first UPDATE, and the file holds the PRIOR values', async () => {
    const h = harness(['--apply', '--i-know-this-writes']);
    await expect(main(h.deps)).resolves.toBe(0);
    expect(h.trace).toEqual(['select:lists', 'select:tasks', 'undo-file', 'update']);
    // Not just present -- BEFORE. An undo written after the write is not an undo.
    expect(h.trace.indexOf('undo-file')).toBeLessThan(h.trace.indexOf('update'));
    expect(JSON.parse(h.files[0][1]).prior).toEqual([{ id: 'l1', status: 'not_started' }]);
  });

  it('updates only the list that is actually wrong', async () => {
    const h = harness(['--apply', '--i-know-this-writes']);
    await main(h.deps);
    expect(h.updates).toEqual([{ status: 'complete', id: 'l1' }]);
  });

  it('refuses to write when the undo file CANNOT be saved', async () => {
    const h = harness(['--apply', '--i-know-this-writes']);
    h.deps.writeFile = () => { throw new Error('disk full'); };
    await expect(main(h.deps)).resolves.toBe(1);
    expect(h.updates).toEqual([]);
  });

  it('one bad row does not abandon the rest', async () => {
    const many = {
      lists: [
        { id: 'a', status: 'not_started', project_id: 'p', cluster: null },
        { id: 'b', status: 'not_started', project_id: 'p', cluster: null },
        { id: 'c', status: 'not_started', project_id: 'p', cluster: null },
      ],
      tasks: [
        { task_list_id: 'a', status: 'complete' },
        { task_list_id: 'b', status: 'complete' },
        { task_list_id: 'c', status: 'complete' },
      ],
    };
    const seen: string[] = [];
    const deps = {
      argv: ['--apply', '--i-know-this-writes'],
      query: async (sql: string, opts?: Record<string, unknown>) => {
        if (/^SELECT id, status, project_id/.test(sql)) return [many.lists, []];
        if (/^SELECT task_list_id/.test(sql)) return [many.tasks, []];
        const id = (opts as any).replacements.id as string;
        if (id === 'b') throw new Error('deadlock detected');
        seen.push(id);
        return [[], []];
      },
      writeFile: () => {},
      log: () => {},
      error: () => {},
    };
    await expect(main(deps)).resolves.toBe(0);
    expect(seen).toEqual(['a', 'c']);
  });

  it('IS IDEMPOTENT against the database: a correct state issues no UPDATE even with both flags', async () => {
    const correct = {
      lists: [{ id: 'l1', status: 'complete', project_id: 'p1', cluster: 'c1' }],
      tasks: [{ task_list_id: 'l1', status: 'complete' }],
    };
    const trace: string[] = [];
    const deps = {
      argv: ['--apply', '--i-know-this-writes'],
      query: async (sql: string) => {
        if (/^SELECT id, status, project_id/.test(sql)) return [correct.lists, []];
        if (/^SELECT task_list_id/.test(sql)) return [correct.tasks, []];
        trace.push('update');
        return [[], []];
      },
      writeFile: () => { trace.push('undo-file'); },
      log: () => {},
      error: () => {},
    };
    await expect(main(deps)).resolves.toBe(0);
    // The real second run. No write, and no undo file for a write that is not happening.
    expect(trace).toEqual([]);
  });

  it('exits 2 when it cannot read, rather than writing on a partial picture', async () => {
    const deps = {
      argv: ['--apply', '--i-know-this-writes'],
      query: async () => { throw new Error('connection refused'); },
      writeFile: () => { throw new Error('should never be reached'); },
      log: () => {},
      error: () => {},
    };
    await expect(main(deps)).resolves.toBe(2);
  });
});
