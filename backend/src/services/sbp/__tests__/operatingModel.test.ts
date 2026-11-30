/**
 * A claimed shape has to be paid for with evidence the spec actually carries.
 *
 * These tests exist because of the failure they prevent, which is not a crash. It is a client
 * opening a demo of their own business and seeing a dispatch map with nothing on it, or a
 * schedule with no times, because something upstream named a shape the data could not support.
 * Every case below is a way to make that claim and be refused.
 */
import {
  OPERATING_MODELS,
  validateOperatingModel,
  requirementsFor,
  type SpecEntitiesView,
} from '../demoShape/operatingModel';

/** A shift-cover business: demand with a time, a roster of people, a state to move through. */
const ENTITIES: SpecEntitiesView = {
  gap: {
    fields: [
      { key: 'id', type: 'text' },
      { key: 'starts_at', type: 'datetime' },
      { key: 'office', type: 'ref' },
      { key: 'state', type: 'enum' },
    ],
  },
  hygienist: {
    fields: [
      { key: 'id', type: 'text' },
      { key: 'name', type: 'text' },
    ],
  },
  reading: {
    fields: [
      { key: 'taken_at', type: 'datetime' },
      { key: 'value', type: 'number' },
    ],
  },
};

describe('a claim about how the business runs', () => {
  it('refuses a kind the engine has no archetype for, and says what it could have been', () => {
    const problems = validateOperatingModel(
      { kind: 'kanban', why: 'it is a board', evidence: [{ entity: 'gap' }] },
      ENTITIES,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0].path).toBe('app.operating_model.kind');
    // The message has to carry the vocabulary: a caller fixing this needs the options.
    for (const kind of OPERATING_MODELS) expect(problems[0].message).toContain(kind);
  });

  it('refuses evidence pointing at an entity this spec does not have', () => {
    const problems = validateOperatingModel(
      { kind: 'pipeline', why: 'work moves through stages', evidence: [{ entity: 'invoice', field: 'state' }] },
      ENTITIES,
    );
    expect(problems.map((p) => p.message)).toContain('entity "invoice" is not in this spec');
  });

  it('refuses evidence pointing at a field the entity does not have', () => {
    const problems = validateOperatingModel(
      { kind: 'pipeline', why: 'work moves through stages', evidence: [{ entity: 'gap', field: 'stage' }] },
      ENTITIES,
    );
    expect(problems.map((p) => p.message)).toContain('"gap" has no field "stage"');
  });

  it('refuses a claim with no evidence at all, because that is an assertion', () => {
    const problems = validateOperatingModel({ kind: 'catalog', why: 'records', evidence: [] }, ENTITIES);
    expect(problems.some((p) => p.path === 'app.operating_model.evidence')).toBe(true);
    expect(problems.some((p) => /assertion/.test(p.message))).toBe(true);
  });

  it('refuses a claim with no sentence saying why', () => {
    const problems = validateOperatingModel(
      { kind: 'catalog', why: '   ', evidence: [{ entity: 'hygienist' }] },
      ENTITIES,
    );
    expect(problems.some((p) => p.path === 'app.operating_model.why')).toBe(true);
  });

  /*
   * The two that matter most. A model can reach for a shape because the business SOUNDS like
   * it, and these are the checks that make the data decide instead.
   */
  it('refuses dispatch when nothing in the evidence says when the work happens', () => {
    const problems = validateOperatingModel(
      {
        kind: 'dispatch',
        why: 'hygienists travel between offices',
        evidence: [{ entity: 'gap', field: 'office' }, { entity: 'hygienist', field: 'name' }],
      },
      ENTITIES,
    );
    const messages = problems.map((p) => p.message).join(' | ');
    expect(messages).toContain('Dispatch needs a datetime or date field');
    expect(messages).toContain('a dispatch job happens at a time');
  });

  it('refuses coverage evidenced from a single record, because coverage is demand meeting people', () => {
    const problems = validateOperatingModel(
      {
        kind: 'coverage',
        why: 'open shifts must be filled',
        evidence: [{ entity: 'gap', field: 'starts_at' }, { entity: 'gap', field: 'office' }],
      },
      ENTITIES,
    );
    expect(problems.map((p) => p.message).join(' | ')).toContain(
      'Coverage spans 2 separate records; the evidence cites 1',
    );
  });

  it('accepts coverage when the spec really does carry demand on a clock and people to meet it', () => {
    expect(
      validateOperatingModel(
        {
          kind: 'coverage',
          why: 'Every open shift has a start time and has to be filled by a hygienist before it.',
          evidence: [
            { entity: 'gap', field: 'starts_at' },
            { entity: 'gap', field: 'office' },
            { entity: 'hygienist' },
          ],
        },
        ENTITIES,
      ),
    ).toEqual([]);
  });

  it('accepts monitor only when something is actually measured over time', () => {
    const good = validateOperatingModel(
      {
        kind: 'monitor',
        why: 'Readings run against a threshold.',
        evidence: [{ entity: 'reading', field: 'value' }, { entity: 'reading', field: 'taken_at' }],
      },
      ENTITIES,
    );
    expect(good).toEqual([]);

    const bad = validateOperatingModel(
      { kind: 'monitor', why: 'we watch it', evidence: [{ entity: 'reading', field: 'taken_at' }] },
      ENTITIES,
    );
    expect(bad.map((p) => p.message).join(' | ')).toContain('Monitor needs a number or meter or money field');
  });

  it('reports every problem at once, so one fix does not earn a second rejection', () => {
    const problems = validateOperatingModel(
      { kind: 'coverage', why: '', evidence: [{ entity: 'nope' }] },
      ENTITIES,
    );
    const paths = problems.map((p) => p.path);
    expect(paths).toContain('app.operating_model.why');
    expect(paths.filter((p) => p.startsWith('app.operating_model.evidence')).length).toBeGreaterThan(1);
  });

  it('refuses something that is not an object at all, because a spec is untrusted input', () => {
    for (const junk of [null, undefined, 'coverage', 42, []]) {
      const problems = validateOperatingModel(junk, ENTITIES);
      expect(problems.length).toBeGreaterThan(0);
    }
  });

  it('every kind in the vocabulary has a rule, or the contract would refuse a word it offers', () => {
    for (const kind of OPERATING_MODELS) {
      const rule = requirementsFor(kind);
      expect(rule.kind).toBe(kind);
      expect(rule.label.length).toBeGreaterThan(0);
      expect(rule.summary.length).toBeGreaterThan(0);
    }
  });

  /*
   * A RESTRICTED field proves nothing, for any kind.
   *
   * Found by a chooser test rather than by reading: `catalog` asks only for a citation that
   * resolves, so a claim backed by nothing but a private phone number passed. A private field is
   * withheld on every screen, so a shape resting on one rests on something nobody will see.
   */
  it('refuses a private field as evidence, even for the kind that asks least', () => {
    const problems = validateOperatingModel(
      { kind: 'catalog', why: 'Records are browsed.', evidence: [{ entity: 'person', field: 'mobile' }] },
      { person: { fields: [{ key: 'name', type: 'text' }, { key: 'mobile', type: 'private' }] } },
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.map((p) => p.message).join(' ')).toContain('private');
  });
});
