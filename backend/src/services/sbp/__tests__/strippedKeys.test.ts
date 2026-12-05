/**
 * The defect class where a producer writes a field and the contract eats it without a word.
 *
 * Four instances of one mechanism, each found weeks later by somebody noticing a page looked
 * wrong: `app.accent`, `source`, `kit_version`, and the agent roster. Every object in
 * `DemoSpecSchema` is a closed Zod object, a closed Zod object strips what it does not declare,
 * and `persistConnectedDemoSpec` stores the parsed value. So the field is not rejected, it is
 * deleted, and everything downstream behaves as though it was never written.
 *
 * Each of the four is reproduced below as the raw-against-parsed pair Zod would actually have
 * produced, which is the honest way to test a defect whose cause has since been patched: the
 * contract declares those four keys today, so a fixture that just parsed a spec would prove
 * nothing. What is under test is the MECHANISM, and the question it answers is "if the contract
 * had not been told about this key, would we have found out". Four times, the answer was no.
 */
import {
  strippedKeys,
  strippingProblems,
  STRIPPING_REFUSED,
  MAX_DEPTH,
} from '../demoSpec/strippedKeys';
import { DemoSpecSchema } from '../demoSpec/contract';

/* eslint-disable @typescript-eslint/no-explicit-any */

describe('the four historical cases, each as the pair Zod would have produced', () => {
  it('1. app.accent: three producers, one consumer, and nothing in between declaring it', () => {
    /*
     * The color was right in the student's folder and on standalone.html, which read the spec off
     * disk and never met this schema, and it was the engine default on every link anyone shared.
     * The measured claim "28 tokens, exactly one of which varies per business" was therefore
     * generous: on a published demo, zero varied.
     */
    const raw = { app: { name: 'Coverage', accent: '#C20E1E' } };
    const parsed = { app: { name: 'Coverage' } };
    expect(strippedKeys(raw, parsed)).toEqual([{ path: 'app.accent', kind: 'string' }]);
  });

  it('2. source: the strip rendered "plan v undefined" for months', () => {
    const raw = { source: { plan_sha: 'a19f', plan_version: '3', generated_at: 'x' } };
    const parsed = {};
    expect(strippedKeys(raw, parsed)).toEqual([{ path: 'source', kind: 'object' }]);
  });

  it('3. kit_version: the engine stamps a version the contract threw away', () => {
    const raw = { kit_version: '43c9ea59523e', schema_version: 2 };
    const parsed = { schema_version: 2 };
    expect(strippedKeys(raw, parsed)).toEqual([{ path: 'kit_version', kind: 'string' }]);
  });

  it('4. the agent roster: a whole screen, blank, because the key never survived', () => {
    const raw = { agents: [{ id: 'agent.offer', name: 'Offer agent' }], people: [{ role: 'Operator' }] };
    const parsed = {};
    expect(strippedKeys(raw, parsed)).toEqual([
      { path: 'agents', kind: 'array' },
      { path: 'people', kind: 'array' },
    ]);
  });
});

describe('what counts as a loss, and what deliberately does not', () => {
  it('reports nothing when the parse kept everything', () => {
    const raw = { a: 1, b: { c: 2 }, d: [{ e: 3 }] };
    expect(strippedKeys(raw, JSON.parse(JSON.stringify(raw)))).toEqual([]);
  });

  it('ignores keys the parse ADDED, because that is what a Zod default does', () => {
    /*
     * A check that complained about defaults would be turned off inside a week, and it would be
     * right to turn it off. The asymmetry is the design: a default is a declared intention and a
     * strip is an accident.
     */
    expect(strippedKeys({ a: 1 }, { a: 1, environment: 'demo' })).toEqual([]);
  });

  it('ignores a CHANGED value, because a transform is also a declared intention', () => {
    expect(strippedKeys({ a: ' x ' }, { a: 'x' })).toEqual([]);
  });

  it('ignores a key whose raw value is undefined, because nobody could have seen it', () => {
    /*
     * The scaffold writes `stops_when: ... || undefined`, and `JSON.stringify` drops it on the
     * way to disk. An in-memory producer setting a field to undefined has not written anything.
     */
    expect(strippedKeys({ a: 1, b: undefined }, { a: 1 })).toEqual([]);
  });

  it('reports a dropped null, because null is a value somebody chose to write', () => {
    expect(strippedKeys({ a: null }, {})).toEqual([{ path: 'a', kind: 'null' }]);
  });

  it('walks into arrays by index, so a key lost on one event is named', () => {
    const raw = { events: [{ id: 'e1' }, { id: 'e2', trace_id: 't2' }] };
    const parsed = { events: [{ id: 'e1' }, { id: 'e2' }] };
    expect(strippedKeys(raw, parsed)).toEqual([{ path: 'events[1].trace_id', kind: 'string' }]);
  });

  it('names a nested path all the way down, because a reader has to find the line', () => {
    const raw = { a: { b: { c: { d: 'gone' } } } };
    const parsed = { a: { b: { c: {} } } };
    expect(strippedKeys(raw, parsed)).toEqual([{ path: 'a.b.c.d', kind: 'string' }]);
  });

  it('reports every loss, not the first, so one failed run says everything', () => {
    const raw = { a: 1, b: 2, c: { d: 3, e: 4 } };
    const parsed = { c: {} };
    expect(strippedKeys(raw, parsed).map((k) => k.path)).toEqual(['a', 'b', 'c.d', 'c.e']);
  });

  it('stops at MAX_DEPTH, and the cap is what stops it', () => {
    /*
     * The cap tested by its effect rather than by its value. Raising MAX_DEPTH to 100000 survived
     * a mutation pass, because the only case here asserted that a deep structure reports nothing,
     * which a limitless walk also satisfies. So this asserts BOTH sides of the boundary: a loss
     * just inside the cap is reported and the same loss just outside it is not.
     *
     * That blind spot is a deliberate trade, not an oversight. No legal spec is twelve objects
     * deep, and a check that can be made to walk forever by a hostile or circular input is a
     * check that can take a build down. Naming the trade in a test is how it stays a trade.
     */
    const nest = (depth: number, leaf: Record<string, unknown>): any => {
      let out: any = leaf;
      for (let i = 0; i < depth; i += 1) out = { down: out };
      return out;
    };
    const inside = nest(MAX_DEPTH - 2, { lost: 'x' });
    expect(strippedKeys(inside, nest(MAX_DEPTH - 2, {}))).toHaveLength(1);

    const beyond = nest(MAX_DEPTH + 2, { lost: 'x' });
    expect(strippedKeys(beyond, nest(MAX_DEPTH + 2, {}))).toEqual([]);

    expect(MAX_DEPTH).toBeGreaterThan(6);
  });

  it('terminates on a circular structure instead of taking the build down with it', () => {
    /*
     * JSON cannot carry a cycle, so this is not about a spec read off disk. It is about an
     * in-memory producer handing one over, which is the case the cap exists for: without it this
     * recurses until the stack goes, and a build that dies with no diagnostic is worse than a
     * field quietly dropped.
     */
    const raw: any = { a: 1 };
    raw.self = raw;
    const parsed: any = { };
    parsed.self = parsed;
    expect(() => strippedKeys(raw, parsed)).not.toThrow();
    expect(strippedKeys(raw, parsed).map((k) => k.path)).toContain('a');
  });

  it('survives a shape change from object to scalar without throwing', () => {
    expect(() => strippedKeys({ a: { b: 1 } }, { a: 'now a string' })).not.toThrow();
    expect(strippedKeys({ a: { b: 1 } }, { a: 'now a string' })).toEqual([]);
  });
});

describe('the gate, and the switch that turns it off', () => {
  it('is ON, and the switch is a constant somebody has to flip deliberately', () => {
    expect(STRIPPING_REFUSED).toBe(true);
  });

  it('strippingProblems reports what strippedKeys found while the switch is on', () => {
    const raw = { app: { name: 'X', accent: '#fff' } };
    const parsed = { app: { name: 'X' } };
    expect(strippingProblems(raw, parsed)).toEqual(strippedKeys(raw, parsed));
  });
});

describe('the keys the contract was deleting are declared now', () => {
  /**
   * The forward-looking half. The four cases above are history; this fails the day a producer
   * writes a sixth key nobody declared, which is the only way the class comes back.
   */
  const spec = (over: Record<string, unknown> = {}): any => ({
    schema_version: 2,
    environment: 'demo',
    app: { name: 'Coverage', descriptor: 'd', accent: '#C20E1E', persona: { name: 'Dana', role: 'Operator' } },
    entities: {},
    screens: {},
    nav: [],
    events: [],
    ...over,
  });

  it.each([
    ['agents', [{ id: 'agent.offer', name: 'Offer agent', purpose: 'p', trigger: 't', autonomy: 'suggests', stops_when: 's', screen: 'approvals' }]],
    ['people', [{ role: 'Operator', decides: ['release the offer'], screen: 'approvals' }]],
    ['guardrails', [{ id: 'G1', statement: 'Never double-book', shown_as: 'held in Approvals' }]],
    ['systems', ['Mandrill', 'Basecamp']],
    ['coverage', [{ story: 'STORY-001', title: 'A story', screen: 'schedule', label: 'Coverage' }]],
  ])('%s survives the parse, so the screen that draws it is not blank', (key, value) => {
    const raw = spec({ [key]: value });
    const parsed = DemoSpecSchema.parse(raw);
    expect(strippedKeys(raw, parsed)).toEqual([]);
    expect((parsed as unknown as Record<string, unknown>)[key]).toEqual(value);
  });

  it.each([
    ['source.inputs', { inputs: ['.colaberry/plan.json', 'command-center/data-model.json'] }],
    ['source.refined', { refined: true }],
  ])('%s survives, which it did not on 2026-12-05', (_name, extra) => {
    /*
     * Keys nine and ten, and the first two found against LIVE CLIENT DATA rather than a fixture.
     * The gate was run over two real client demos on the day it deployed and refused both: the
     * platform build writes what it read and whether a refinement pass ran, the contract had
     * never been told about either, and a published demo therefore could not say what it was
     * built from while the unpublished artifact could.
     *
     * The shapes here are the ones the live specs actually carry, read off them rather than
     * guessed: an array of repository-relative paths, and a boolean.
     */
    const raw = spec({ source: { plan_version: '3', ...extra } });
    const parsed = DemoSpecSchema.parse(raw);
    expect(strippedKeys(raw, parsed)).toEqual([]);
  });

  it('an undeclared key INSIDE source is still caught, so the object stays closed', () => {
    // Declaring two keys is not the same as giving up on the object, and this is the difference.
    const raw = spec({ source: { plan_version: '3', nobody_declared_this: 'x' } });
    const parsed = DemoSpecSchema.parse(raw);
    expect(strippedKeys(raw, parsed)).toEqual([{ path: 'source.nobody_declared_this', kind: 'string' }]);
  });

  it('a key NOBODY declared is still caught, which is the whole point of keeping the gate', () => {
    const raw = spec({ telemetry: { opened_at: 'x' } });
    const parsed = DemoSpecSchema.parse(raw);
    expect(strippedKeys(raw, parsed)).toEqual([{ path: 'telemetry', kind: 'object' }]);
  });

  it('a spec that carries none of the five parses exactly as it did before', () => {
    const raw = spec();
    expect(strippedKeys(raw, DemoSpecSchema.parse(raw))).toEqual([]);
  });
});
