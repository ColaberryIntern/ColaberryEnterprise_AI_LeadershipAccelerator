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
import { planBackfill, formatPlan, ListRow, TaskRow } from '../backfillListStatus';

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
