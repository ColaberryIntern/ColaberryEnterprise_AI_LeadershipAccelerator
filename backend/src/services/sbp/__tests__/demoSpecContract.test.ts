/**
 * demo-spec v2: shape and content.
 *
 * Both directions are asserted throughout. A validator that only ever rejects is as useless as
 * one that only ever accepts, and "one-way tests" is the failure this repo keeps rediscovering.
 */
import {
  ACTION_LIFECYCLE,
  DEMO_ENVIRONMENTS,
  validateDemoSpecShape,
  isDemoSpecShapeValid,
  visualFieldProblems,
} from '../demoSpec/contract';
import {
  ALLOWED_SPEC_KEYS,
  RESTRICTED_PROJECT_FIELDS,
  checkDemoSpecContent,
  isDemoSpecContentClean,
} from '../demoSpec/contentPolicy';

/** A minimal VALID v2 event, so each test mutates exactly one thing away from valid. */
function validEvent(over: Record<string, unknown> = {}) {
  return {
    event_id: 'evt_1',
    occurred_at: '2026-11-20T16:10:00Z',
    work_id: 'work_1',
    trace_id: 'trace_1',
    parent_event_id: null,
    actor: { type: 'agent', id: 'agent_compliance', label: 'Compliance Checker', verified: false },
    human_owner_id: 'human_1',
    action: 'Check overtime eligibility',
    status: 'awaiting' in over ? 'proposed' : 'succeeded',
    risk_level: 'high',
    autonomy_tier: 'A2',
    reason_summary: 'The shift would exceed the configured overtime threshold',
    evidence_refs: ['evidence_1'],
    policy_refs: ['policy_ot'],
    approval: { required: true, status: 'pending', assigned_to: 'human_1' },
    side_effects: [],
    reversible: true,
    recovery_ref: null,
    environment: 'demo',
    ...over,
  };
}

function validSpec(over: Record<string, unknown> = {}) {
  return {
    schema_version: 2,
    environment: 'demo',
    app: { name: 'ShiftFill', descriptor: 'shift coverage', persona: { name: 'Dana', role: 'Office manager' } },
    events: [validEvent()],
    ...over,
  };
}

describe('demo-spec v2 shape: the happy path really is valid', () => {
  it('accepts a well-formed spec', () => {
    expect(validateDemoSpecShape(validSpec())).toEqual([]);
    expect(isDemoSpecShapeValid(validSpec())).toBe(true);
  });

  it.each(ACTION_LIFECYCLE)('accepts lifecycle state %s', (status) => {
    expect(validateDemoSpecShape(validSpec({ events: [validEvent({ status })] }))).toEqual([]);
  });

  it.each(DEMO_ENVIRONMENTS)('accepts environment %s', (environment) => {
    const spec = validSpec({ environment, events: [validEvent({ environment })] });
    expect(validateDemoSpecShape(spec)).toEqual([]);
  });
});

describe('demo-spec v2 shape: what it refuses', () => {
  it('REFUSES the v1 flat who field and names the missing actor', () => {
    const v1Event: Record<string, unknown> = validEvent();
    delete v1Event.actor;
    delete v1Event.human_owner_id;
    v1Event.who = 'agent';

    const problems = validateDemoSpecShape(validSpec({ events: [v1Event] }));
    expect(problems.length).toBeGreaterThan(0);
    const paths = problems.map((p) => p.path).join(' ');
    expect(paths).toContain('actor');
    expect(paths).toContain('human_owner_id');
  });

  it('REFUSES status "done", which is not a lifecycle member', () => {
    const problems = validateDemoSpecShape(validSpec({ events: [validEvent({ status: 'done' })] }));
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.map((p) => p.path).join(' ')).toContain('status');
  });

  it('REFUSES environment "production": a demo may never describe itself as live', () => {
    const problems = validateDemoSpecShape(validSpec({ environment: 'production' }));
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.map((p) => p.path).join(' ')).toContain('environment');
  });

  it('REFUSES an event missing its causal fields, so a handoff cannot be untraceable', () => {
    const e: Record<string, unknown> = validEvent();
    delete e.work_id;
    delete e.trace_id;
    const paths = validateDemoSpecShape(validSpec({ events: [e] })).map((p) => p.path).join(' ');
    expect(paths).toContain('work_id');
    expect(paths).toContain('trace_id');
  });

  it('REFUSES an agent action with no accountable human', () => {
    const e: Record<string, unknown> = validEvent();
    delete e.human_owner_id;
    expect(validateDemoSpecShape(validSpec({ events: [e] })).length).toBeGreaterThan(0);
  });

  it('REFUSES schema_version 1, so a v1 spec cannot be served by a v2 engine', () => {
    expect(validateDemoSpecShape(validSpec({ schema_version: 1 })).length).toBeGreaterThan(0);
  });
});

describe('content policy: restricted project text cannot be published', () => {
  const RESTRICTED = { organization_name: 'Herriman Dental Group' };

  it('passes a clean spec', () => {
    expect(checkDemoSpecContent(validSpec(), RESTRICTED)).toEqual([]);
    expect(isDemoSpecContentClean(validSpec(), RESTRICTED)).toBe(true);
  });

  it('catches a restricted value at the TOP level', () => {
    const spec = validSpec({ app: { name: 'Herriman Dental Group', descriptor: 'x', persona: { name: 'a', role: 'b' } } });
    const problems = checkDemoSpecContent(spec, RESTRICTED);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0].message).toContain('organization_name');
  });

  it('catches a restricted value NESTED DEEP inside an event', () => {
    const spec = validSpec({
      events: [validEvent({ reason_summary: 'Escalated to Herriman Dental Group for review' })],
    });
    const problems = checkDemoSpecContent(spec, RESTRICTED);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0].path).toContain('events[0].reason_summary');
  });

  it('catches a restricted value inside an ARRAY of strings', () => {
    const spec = validSpec({ events: [validEvent({ side_effects: ['notified Herriman Dental Group'] })] });
    expect(checkDemoSpecContent(spec, RESTRICTED).length).toBeGreaterThan(0);
  });

  it('matches case-insensitively, so lower-casing is not a bypass', () => {
    const spec = validSpec({ events: [validEvent({ action: 'ping herriman dental group' })] });
    expect(checkDemoSpecContent(spec, RESTRICTED).length).toBeGreaterThan(0);
  });

  it.each(RESTRICTED_PROJECT_FIELDS)('refuses a value copied from %s', (field) => {
    const secret = `SENTINEL-${field}-VALUE`;
    const spec = validSpec({ events: [validEvent({ action: `did ${secret}` })] });
    expect(checkDemoSpecContent(spec, { [field]: secret }).length).toBeGreaterThan(0);
  });

  it('FAILS CLOSED on an unknown top-level key', () => {
    const spec = validSpec({ sneaky_passthrough: { raw: 'anything' } } as Record<string, unknown>);
    const problems = checkDemoSpecContent(spec, {});
    expect(problems.some((p) => p.path === 'sneaky_passthrough')).toBe(true);
  });

  it('allows every key on ALLOWED_SPEC_KEYS, so the policy is not simply "refuse everything"', () => {
    const spec: Record<string, unknown> = validSpec();
    for (const k of ALLOWED_SPEC_KEYS) if (!(k in spec)) spec[k] = [];
    expect(checkDemoSpecContent(spec, {}).filter((p) => p.message.includes('ALLOWED_SPEC_KEYS'))).toEqual([]);
  });

  it('ignores a restricted value shorter than 4 chars, which would refuse every spec', () => {
    const spec = validSpec({ events: [validEvent({ action: 'AI triage' })] });
    expect(checkDemoSpecContent(spec, { organization_name: 'AI' })).toEqual([]);
  });

  it('is NOT fooled by a null or absent restricted value', () => {
    expect(checkDemoSpecContent(validSpec(), { organization_name: null })).toEqual([]);
    expect(checkDemoSpecContent(validSpec(), {})).toEqual([]);
  });
});

/*
 * THE ONE EXEMPT FIELD.
 *
 * `source.inputs` holds the repository-relative paths a build read, and they all begin with the
 * platform's own tooling directory, `.colaberry/`. The platform's own `organization_name` is
 * "Colaberry", so the scan was guaranteed to fire there and no platform-built demo carrying
 * `inputs` could be published at all. Measured on a real refusal, 2026-12-06.
 *
 * Both directions, as this file's own header demands: the exemption works, AND it is the only
 * thing exempt. The second half is the one that matters, because an exemption that quietly
 * covered its neighbours would be a hole rather than a fix.
 */
describe('content policy: source.inputs is exempt, and nothing else is', () => {
  const RESTRICTED = { organization_name: 'Colaberry' };
  const withSource = (source: Record<string, unknown>) => validSpec({ source });

  it('publishes a spec whose inputs carry the platform tooling directory', () => {
    const spec = withSource({
      inputs: ['.colaberry/plan.json', '.colaberry/manifest.json', 'command-center/data-model.json'],
    });
    expect(checkDemoSpecContent(spec, RESTRICTED)).toEqual([]);
    expect(isDemoSpecContentClean(spec, RESTRICTED)).toBe(true);
  });

  it('still refuses the SAME value in any other field of source', () => {
    for (const field of ['project', 'seed', 'plan_version', 'generated_at', 'plan_sha256', 'kit_version']) {
      const problems = checkDemoSpecContent(withSource({ [field]: 'built for Colaberry' }), RESTRICTED);
      expect(problems.map((p) => p.path)).toContain(`source.${field}`);
    }
  });

  it('still refuses the same value everywhere else in the spec', () => {
    const spec = validSpec({
      app: { name: 'Colaberry Quoting', descriptor: 'x', persona: { name: 'a', role: 'b' } },
      source: { inputs: ['.colaberry/plan.json'] },
    });
    const problems = checkDemoSpecContent(spec, RESTRICTED);
    expect(problems.length).toBe(1);
    expect(problems[0].path).toBe('app.name');
  });

  it('does NOT exempt a nested value underneath inputs, so an object there is scanned', () => {
    const spec = withSource({ inputs: [{ path: '.colaberry/plan.json' }] });
    const problems = checkDemoSpecContent(spec, RESTRICTED);
    expect(problems.map((p) => p.path)).toEqual(['source.inputs[0].path']);
  });

  it('does not exempt a field merely NAMED inputs somewhere else', () => {
    const spec = validSpec({ events: [validEvent({ side_effects: ['.colaberry/plan.json'] })] });
    expect(checkDemoSpecContent(spec, RESTRICTED).length).toBeGreaterThan(0);
  });

  /*
   * The LEADING anchor, pinned on its own.
   *
   * Without `^source\.` the pattern would exempt an `inputs` array anywhere in the spec, and
   * `entities` is an open record, so a producer could put one there. This is the assertion that
   * fails if somebody later relaxes the start of the pattern.
   */
  it('does not exempt an inputs array that is NOT under source', () => {
    const spec = validSpec({ entities: { quote: { inputs: ['.colaberry/plan.json'] } } });
    const problems = checkDemoSpecContent(spec, RESTRICTED);
    expect(problems.map((p) => p.path)).toEqual(['entities.quote.inputs[0]']);
  });

  it('exempts the scan only, never the shape: the contract still wants strings', () => {
    const bad = withSource({ inputs: [{ path: '.colaberry/plan.json' }] });
    expect(isDemoSpecShapeValid(bad)).toBe(false);
    expect(isDemoSpecShapeValid(withSource({ inputs: ['.colaberry/plan.json'] }))).toBe(true);
  });
});

/**
 * The keys the pictures are drawn from.
 *
 * These are OPTIONAL and they are not in the schema, for the reason written on the function: the
 * schema strips what it does not know and runs again at request time, so tightening it would
 * silently delete keys and could take a published demo away over a chart. The cost of leaving
 * them out is that a wrong type loses a picture in silence, and that is what this reports.
 */
describe('visual field keys: wrong types are found, right ones are left alone', () => {
  const withFields = (fields: unknown[]) => validSpec({ entities: { gap: { fields, rows: [] } } });

  it('accepts the shapes the contract documents, so this is not a refuse-everything check', () => {
    expect(visualFieldProblems(withFields([
      { key: 'minutes', type: 'number', max: 30, warn: 24, unit: 'min' },
      { key: 'load', type: 'meter', target: 8.5, unit: 'hours' },
      { key: 'status', type: 'enum', tones: { open: 'attention', filled: 'ok', urgent: 'strong' }, labels: { open: 'Open' } },
      { key: 'who', type: 'text' },
    ]))).toEqual([]);
  });

  it('accepts a spec with no entities at all, which the platform generator emits', () => {
    expect(visualFieldProblems(validSpec())).toEqual([]);
    expect(visualFieldProblems(validSpec({ entities: {} }))).toEqual([]);
    // And is not fooled by junk in the opaque half: it reports on what it can read, not on shape.
    expect(visualFieldProblems({ entities: { gap: 'not an object' } })).toEqual([]);
  });

  it('names the number that is not a number, and says what it costs', () => {
    // The real failure: `max: "30"` is a string, so no ceiling is read, so the meter is never
    // planned and the value appears bare. Nothing errors. Nothing is logged.
    const found = visualFieldProblems(withFields([{ key: 'minutes', type: 'number', max: '30' }]));
    expect(found).toHaveLength(1);
    expect(found[0].path).toBe('entities.gap.fields[0] (minutes)');
    expect(found[0].message).toContain('max must be a number');
    expect(found[0].message).toContain('never drawn');
  });

  it.each(['target', 'warn'])('finds a non-numeric %s too', (key) => {
    const found = visualFieldProblems(withFields([{ key: 'm', type: 'number', max: 10, [key]: 'x' }]));
    expect(found.map((p) => p.message.split(' ')[0])).toEqual([key]);
  });

  it('finds a warn with nothing to warn against', () => {
    const found = visualFieldProblems(withFields([{ key: 'm', type: 'number', warn: 8 }]));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('no max or target');
    // And is satisfied by either of the two keys that can supply one.
    expect(visualFieldProblems(withFields([{ key: 'm', type: 'number', warn: 8, max: 10 }]))).toEqual([]);
    expect(visualFieldProblems(withFields([{ key: 'm', type: 'number', warn: 8, target: 10 }]))).toEqual([]);
  });

  it('finds a meter with no scale, which can only draw an empty bar', () => {
    const found = visualFieldProblems(withFields([{ key: 'load', type: 'meter', unit: 'hours' }]));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('needs a numeric max or target');
  });

  it('finds a tone that is not one of the three, which renders as no tone', () => {
    const found = visualFieldProblems(withFields([
      { key: 'status', type: 'enum', tones: { open: 'red', filled: 'ok' } },
    ]));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('"red" renders as no tone');
    // The valid value in the same object is not reported, so the finding points at one thing.
    expect(found[0].message).toContain('for "open"');
  });

  it('finds tones and labels that are not objects, and a unit that is not a string', () => {
    const found = visualFieldProblems(withFields([
      { key: 'a', type: 'enum', tones: ['ok'] },
      { key: 'b', type: 'enum', labels: 'Open' },
      { key: 'c', type: 'number', unit: 5 },
    ]));
    expect(found.map((p) => p.path)).toEqual([
      'entities.gap.fields[0] (a)', 'entities.gap.fields[1] (b)', 'entities.gap.fields[2] (c)',
    ]);
  });

  describe('the declared waiting period', () => {
    const fields = [
      { key: 'opens_at', type: 'datetime' },
      { key: 'replies_due', type: 'datetime' },
      { key: 'state', type: 'enum' },
    ];
    const spec = (window: unknown) => validSpec({ entities: { gap: { fields, rows: [], window } } });

    it('accepts a window naming two fields the entity declares', () => {
      expect(visualFieldProblems(spec({ from: 'opens_at', to: 'replies_due', label: 'replies due' }))).toEqual([]);
      // And a spec with no window at all is silent, which is every demo published so far.
      expect(visualFieldProblems(validSpec({ entities: { gap: { fields, rows: [] } } }))).toEqual([]);
    });

    it('names an end that points at a field the entity does not have', () => {
      // Not a typo to forgive: a promise about data that is not there.
      const found = visualFieldProblems(spec({ from: 'opens_at', to: 'nope' }));
      expect(found).toHaveLength(1);
      expect(found[0].path).toBe('entities.gap.window');
      expect(found[0].message).toContain('does not declare');
    });

    it('names a window that is not an object, and one with no length', () => {
      expect(visualFieldProblems(spec('opens_at..replies_due'))[0].message).toContain('must be an object');
      const same = visualFieldProblems(spec({ from: 'opens_at', to: 'opens_at' }));
      expect(same.some((p) => /no length/.test(p.message))).toBe(true);
    });
  });

  it('reports every field, not just the first, so one round trip names them all', () => {
    const found = visualFieldProblems(withFields([
      { key: 'a', type: 'number', max: '1' },
      { key: 'b', type: 'meter' },
      { key: 'c', type: 'enum', tones: { x: 'bright' } },
    ]));
    expect(found).toHaveLength(3);
  });
});
