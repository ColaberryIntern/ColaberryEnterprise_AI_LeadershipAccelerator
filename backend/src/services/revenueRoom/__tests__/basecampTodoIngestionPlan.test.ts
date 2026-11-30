import type { IngestibleTodo, InitiativeMapEntry } from '../basecampInitiativeMap';
import { INGESTION_ACTOR, buildIngestionPlan } from '../basecampTodoIngestionPlan';
import { validateLink } from '../evidenceLinkService';

/**
 * R5 - the plan, which is the whole run decided before anything is written.
 *
 * Asserting on the plan rather than on the database is the point of the split: "given these
 * todos and this map, exactly these links and no others" is checkable, where "the database
 * received what the database received" is not.
 */
const todo = (over: Partial<IngestibleTodo> = {}): IngestibleTodo => ({
  bcId: '900001',
  projectId: 'P1',
  todolistId: 'L1',
  todolistName: 'A list',
  projectName: 'A project',
  title: 'Do the thing',
  appUrl: 'https://3.basecamp.com/3945211/buckets/7463955/todos/900001',
  status: 'active',
  createdAt: new Date('2026-11-01T12:00:00Z'),
  ...over,
});

const MAP: InitiativeMapEntry[] = [{
  kind: 'todolist',
  id: 'L1',
  label: 'Frontier Lab Partnership',
  initiativeType: 'hypothesis',
  initiativeKey: 'hypothesis_partner_delivered',
  relation: 'discussed',
  confidence: 0.9,
  evidence: 'the list names frontier labs, which is what this hypothesis is a bet about',
  source: 'seed',
}];

describe('the links a run would make', () => {
  it('links a declared todo with the declaration\'s own type, key, relation and confidence', () => {
    const plan = buildIngestionPlan([todo()], MAP);
    expect(plan.links).toHaveLength(1);
    expect(plan.links[0]).toMatchObject({
      sourceSystem: 'basecamp_todo',
      sourceId: '900001',
      initiativeType: 'hypothesis',
      initiativeKey: 'hypothesis_partner_delivered',
      relation: 'discussed',
      confidence: 0.9,
      linkMethod: 'automatic',
      linkedBy: INGESTION_ACTOR,
    });
  });

  /**
   * `observed_at` is the difference between a timeline and a list sorted by when a cron
   * noticed things. R3's schema says it is never defaulted to now, and this is the first job
   * that has to honour that.
   */
  it('observes the todo at its Basecamp creation time, never at run time', () => {
    const created = new Date('2026-03-14T09:00:00Z');
    const plan = buildIngestionPlan([todo({ createdAt: created })], MAP);
    expect(plan.links[0].observedAt).toEqual(created);
    expect(plan.links[0].observedAt.getTime()).not.toBeCloseTo(Date.now(), -5);
  });

  it('points at the todo rather than copying it', () => {
    const plan = buildIngestionPlan([todo()], MAP);
    expect(plan.links[0].sourceUrl).toContain('basecamp.com');
    // The spine stores pointers. A description field would be content, which its schema
    // forbids by name.
    expect(Object.keys(plan.links[0])).not.toContain('description');
  });

  it('records WHY the link was made, naming the declaration that caused it', () => {
    const notes = buildIngestionPlan([todo()], MAP).links[0].notes ?? '';
    expect(notes).toContain('Frontier Lab Partnership');
    expect(notes).toContain('L1');
    expect(notes).toContain('hypothesis_partner_delivered');
    expect(notes).toContain('seed');
  });

  it('survives the spine\'s own validator, which is what will really judge it', () => {
    // Without this, a plan could look perfect here and be rejected one link at a time in
    // production for a field this file never thought about.
    const plan = buildIngestionPlan([todo()], MAP);
    expect(() => validateLink(plan.links[0])).not.toThrow();
  });

  it('makes no link at all when the map is empty', () => {
    expect(buildIngestionPlan([todo()], []).links).toHaveLength(0);
  });
});

describe('what the run refused, counted by reason', () => {
  it('counts each refusal under its own reason', () => {
    const plan = buildIngestionPlan([
      todo({ bcId: '1' }),
      todo({ bcId: '2', status: 'trashed' }),
      todo({ bcId: '3', todolistId: 'OTHER', todolistName: 'Undeclared' }),
      todo({ bcId: '4', createdAt: new Date('nope') }),
    ], MAP);
    expect(plan.links).toHaveLength(1);
    expect(plan.skipped).toEqual({
      trashed: 1, undeclared_container: 1, unusable_row: 1,
    });
  });

  it('always reports all three reasons, including the zeros', () => {
    // A key that only appears when non-zero makes "no rows were unusable" and "nobody
    // counted unusable rows" the same payload.
    expect(buildIngestionPlan([], MAP).skipped).toEqual({
      trashed: 0, undeclared_container: 0, unusable_row: 0,
    });
  });
});

describe('coverage', () => {
  it('reports considered, matched and a floored percent', () => {
    const todos = [
      todo({ bcId: '1' }), todo({ bcId: '2' }),
      todo({ bcId: '3', todolistId: 'X' }),
    ];
    expect(buildIngestionPlan(todos, MAP).coverage).toEqual({
      considered: 3, matched: 2, pct: 66,
    });
  });

  /**
   * 0/0 is not 0%. An empty mirror has no coverage to report, and "0%" would read as "the map
   * covers nothing" when the truth is "there was nothing to cover" - a claim about the map
   * made from an absence of data about the map.
   */
  it('reports a null percent for an empty mirror rather than zero', () => {
    expect(buildIngestionPlan([], MAP).coverage).toEqual({
      considered: 0, matched: 0, pct: null,
    });
  });
});

describe('the plan carries its own coverage gap', () => {
  it('names the undeclared containers it saw', () => {
    const plan = buildIngestionPlan([
      todo({ bcId: '1' }),
      todo({ bcId: '2', todolistId: 'BIG', todolistName: 'Undeclared big list' }),
      todo({ bcId: '3', todolistId: 'BIG', todolistName: 'Undeclared big list' }),
    ], MAP);
    expect(plan.unmatchedContainers).toHaveLength(1);
    expect(plan.unmatchedContainers[0]).toMatchObject({ id: 'BIG', todoCount: 2 });
  });
});
