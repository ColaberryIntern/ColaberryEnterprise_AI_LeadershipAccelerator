import {
  type IngestibleTodo,
  type InitiativeMapEntry,
  SEED_MAP,
  effectiveMap,
  rankUnmatchedContainers,
  resolveInitiative,
} from '../basecampInitiativeMap';

/**
 * R5 - the matching rule, tested on the decision rather than on its side effects.
 *
 * The expensive failure of this subsystem is not a crash. It is a plausible wrong answer: a
 * todo linked to a revenue bet it has nothing to do with, which does not look like a bug to
 * anyone reading the timeline. So these assert what `resolveInitiative` DECIDES, which is the
 * only place that failure is visible.
 */
const todo = (over: Partial<IngestibleTodo> = {}): IngestibleTodo => ({
  bcId: '900001',
  projectId: '7463955',
  todolistId: '10470892344',
  todolistName: 'Revenue Room',
  projectName: 'Ali Personal',
  title: 'Do the thing',
  appUrl: 'https://3.basecamp.com/3945211/buckets/7463955/todos/900001',
  status: 'active',
  createdAt: new Date('2026-11-01T12:00:00Z'),
  ...over,
});

const entry = (over: Partial<InitiativeMapEntry> = {}): InitiativeMapEntry => ({
  kind: 'todolist',
  id: '10470892344',
  label: 'A list',
  initiativeType: 'hypothesis',
  initiativeKey: 'hypothesis_paid_accelerator',
  relation: 'produced',
  confidence: 0.8,
  evidence: 'because the test says so, at sufficient length to be realistic',
  source: 'seed',
  ...over,
});

describe('nothing is linked without a declaration', () => {
  it('refuses a todo whose container nobody has declared', () => {
    const out = resolveInitiative(todo(), []);
    expect(out.matched).toBe(false);
    if (out.matched) throw new Error('unreachable');
    expect(out.reason).toBe('undeclared_container');
    // The container is NAMED in the refusal, which is what makes the gap workable.
    expect(out.container).toEqual({ kind: 'todolist', id: '10470892344' });
  });

  /**
   * The single most important assertion in this file. A title matcher would have linked all
   * three of these; a declared map links none. If this ever starts matching, someone has
   * added inference and the timelines have quietly become untrustworthy.
   */
  it('does not infer an initiative from words in the title', () => {
    const tempting = [
      'Partner with Anthropic on delivery',
      'Paid accelerator pilot for a mid-market enterprise',
      'Workforce funded cohort via TWC',
    ];
    for (const title of tempting) {
      const out = resolveInitiative(todo({ title, todolistId: '999', projectId: '888' }), SEED_MAP);
      expect(out.matched).toBe(false);
    }
  });
});

describe('grain: the todolist is the more specific claim', () => {
  const map = [
    entry({ kind: 'project', id: '7463955', initiativeKey: 'hypothesis_higher_education' }),
    entry({ kind: 'todolist', id: '10470892344', initiativeKey: 'hypothesis_paid_accelerator' }),
  ];

  it('prefers the todolist declaration when both are declared', () => {
    const out = resolveInitiative(todo(), map);
    expect(out.matched).toBe(true);
    if (!out.matched) throw new Error('unreachable');
    expect(out.via).toBe('todolist');
    expect(out.entry.initiativeKey).toBe('hypothesis_paid_accelerator');
  });

  it('falls back to the project when the todo is in an undeclared list', () => {
    const out = resolveInitiative(todo({ todolistId: '55555', todolistName: 'Other' }), map);
    expect(out.matched).toBe(true);
    if (!out.matched) throw new Error('unreachable');
    expect(out.via).toBe('project');
    expect(out.entry.initiativeKey).toBe('hypothesis_higher_education');
  });

  it('uses the project when the todo has no todolist at all', () => {
    const out = resolveInitiative(todo({ todolistId: null, todolistName: null }), map);
    expect(out.matched).toBe(true);
    if (!out.matched) throw new Error('unreachable');
    expect(out.via).toBe('project');
  });
});

describe('what is refused before the map is even consulted', () => {
  it('refuses a trashed todo even inside a declared container', () => {
    const out = resolveInitiative(todo({ status: 'trashed' }), [entry()]);
    expect(out.matched).toBe(false);
    if (out.matched) throw new Error('unreachable');
    expect(out.reason).toBe('trashed');
  });

  it('links a completed todo: finished work is evidence', () => {
    const out = resolveInitiative(todo({ status: 'completed' }), [entry()]);
    expect(out.matched).toBe(true);
  });

  it('refuses a row with no usable created_at, rather than defaulting it to now', () => {
    const out = resolveInitiative(
      todo({ createdAt: new Date('not a date') }), [entry()],
    );
    expect(out.matched).toBe(false);
    if (out.matched) throw new Error('unreachable');
    expect(out.reason).toBe('unusable_row');
  });

  /**
   * Pins the `instanceof Date` clause specifically, which the NaN-date case above does NOT
   * reach: `new Date('not a date')` IS a Date, so the later getTime check catches it and the
   * instanceof check could be deleted without any test noticing. A mutation run found exactly
   * that gap.
   *
   * The clause is not redundant. `observedAt` arrives from a database row, and a value that is
   * a string rather than a Date would pass an instanceof-less guard and then throw on
   * `.getTime()` - turning one unusable row into a crashed ingestion run instead of one
   * refused row. Typed callers cannot do this; a JSON-parsed row can.
   */
  it('refuses a non-Date created_at instead of throwing on it', () => {
    const raw = todo();
    (raw as unknown as Record<string, unknown>).createdAt = '2026-11-01T12:00:00Z';
    let out!: ReturnType<typeof resolveInitiative>;
    expect(() => { out = resolveInitiative(raw, [entry()]); }).not.toThrow();
    expect(out.matched).toBe(false);
    if (out.matched) throw new Error('unreachable');
    expect(out.reason).toBe('unusable_row');
  });

  it('refuses a null created_at the same way', () => {
    const raw = todo();
    (raw as unknown as Record<string, unknown>).createdAt = null;
    expect(() => resolveInitiative(raw, [entry()])).not.toThrow();
    expect(resolveInitiative(raw, [entry()]).matched).toBe(false);
  });

  it('refuses a row with a blank id, which the spine identifies links by', () => {
    const out = resolveInitiative(todo({ bcId: '   ' }), [entry()]);
    expect(out.matched).toBe(false);
    if (out.matched) throw new Error('unreachable');
    expect(out.reason).toBe('unusable_row');
  });
});

describe('a human declaration beats the seeded one', () => {
  it('overrides a seeded entry for the same container', () => {
    const assigned = entry({
      kind: 'project',
      id: '17200971',
      initiativeKey: 'hypothesis_higher_education',
      confidence: 0.95,
      source: 'assigned',
      assignedBy: 'ali@colaberry.com',
    });
    const merged = effectiveMap([assigned]);
    const twc = merged.filter((e) => e.kind === 'project' && e.id === '17200971');
    // One entry, not two: a container cannot be declared twice or the match order decides.
    expect(twc).toHaveLength(1);
    expect(twc[0].initiativeKey).toBe('hypothesis_higher_education');
    expect(twc[0].source).toBe('assigned');
  });

  it('keeps the seeded entries that nobody overrode', () => {
    const merged = effectiveMap([]);
    expect(merged).toHaveLength(SEED_MAP.length);
    expect(merged.every((e) => e.source === 'seed')).toBe(true);
  });

  it('marks a stored entry as assigned even if it claims to be seeded', () => {
    // Otherwise a row written with the wrong source would present a human's decision as the
    // repo's, which is the one distinction the declaration table exists to draw.
    const merged = effectiveMap([entry({ kind: 'project', id: '42', source: 'seed' })]);
    expect(merged.find((e) => e.id === '42')?.source).toBe('assigned');
  });
});

describe('the undeclared containers are named and sized', () => {
  const todos = [
    todo({ bcId: '1', todolistId: 'L1', todolistName: 'Big list' }),
    todo({ bcId: '2', todolistId: 'L1', todolistName: 'Big list',
      createdAt: new Date('2026-11-20T00:00:00Z') }),
    todo({ bcId: '3', todolistId: 'L1', todolistName: 'Big list' }),
    todo({ bcId: '4', todolistId: 'L2', todolistName: 'Small list' }),
    todo({ bcId: '5', todolistId: 'L3', todolistName: 'Declared', }),
    todo({ bcId: '6', status: 'trashed', todolistId: 'L4', todolistName: 'All trash' }),
  ];
  const map = [entry({ kind: 'todolist', id: 'L3' })];

  it('ranks by todo count, biggest first', () => {
    const out = rankUnmatchedContainers(todos, map);
    expect(out.map((c) => [c.id, c.todoCount])).toEqual([['L1', 3], ['L2', 1]]);
  });

  it('leaves out containers that are already declared', () => {
    expect(rankUnmatchedContainers(todos, map).some((c) => c.id === 'L3')).toBe(false);
  });

  /**
   * A container whose only todos are trashed is not a coverage gap, and proposing it would
   * send someone to declare a dead list. `trashed` is a different refusal from `undeclared`
   * precisely so this can be true.
   */
  it('does not propose a container holding only trashed todos', () => {
    expect(rankUnmatchedContainers(todos, map).some((c) => c.id === 'L4')).toBe(false);
  });

  it('reports the newest todo in each container, so a dead list looks dead', () => {
    const l1 = rankUnmatchedContainers(todos, map).find((c) => c.id === 'L1');
    expect(l1?.latestAt).toBe('2026-11-20T00:00:00.000Z');
  });

  it('names a container Basecamp gave no label for, rather than dropping it', () => {
    const out = rankUnmatchedContainers(
      [todo({ bcId: '9', todolistId: 'L9', todolistName: null })], [],
    );
    expect(out[0].label).toContain('L9');
  });

  it('honors the limit', () => {
    const many = Array.from({ length: 40 }, (_, i) => todo({
      bcId: `m${i}`, todolistId: `LL${i}`, todolistName: `List ${i}`,
    }));
    expect(rankUnmatchedContainers(many, [], 5)).toHaveLength(5);
  });
});

describe('the seed is small, declared, and honest about it', () => {
  it('declares three containers and no more', () => {
    // Guarding the size is guarding the decision: the reason it is three is that a fourth
    // would require asserting whether a client engagement is a "paid 90-day accelerator",
    // which is Ali's knowledge. If this number grows in a diff, that claim is being made.
    expect(SEED_MAP).toHaveLength(3);
  });

  it('gives every entry a real evidence sentence and a legal confidence', () => {
    for (const e of SEED_MAP) {
      expect(e.evidence.length).toBeGreaterThan(40);
      expect(e.confidence).toBeGreaterThan(0);
      expect(e.confidence).toBeLessThanOrEqual(1);
    }
  });

  it('declares only initiative keys the spine will accept', () => {
    // A seeded key the spine rejects would fail one link at a time at write time, reporting a
    // link problem for what is actually a map problem.
    const legal = new Set([
      'hypothesis_paid_accelerator', 'hypothesis_annual_enterprise',
      'hypothesis_workforce_funded', 'hypothesis_higher_education',
      'hypothesis_partner_delivered', 'membership_subscriptions',
    ]);
    for (const e of SEED_MAP) expect(legal.has(e.initiativeKey)).toBe(true);
  });
});
