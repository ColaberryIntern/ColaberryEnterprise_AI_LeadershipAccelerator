/**
 * A proposer may choose the shape. It may not invent one.
 *
 * These tests are written against the defect that every generated demo came out as the same app
 * with different nouns. The chooser is the step that names how a business runs so the screens can
 * follow it, and the thing most worth proving is NOT that it answers: it is that a wrong answer
 * is refused rather than rendered. A demo that confidently draws a calendar for records with
 * nothing on a clock is worse than one that leads with a table and says why.
 *
 * Every test here uses a fake client. There is no network, no key and no cost, and a run cannot
 * pass for the wrong reason because the model happened to answer well that day.
 */
import {
  chooseOperatingModel,
  entitiesFromDataModel,
  specFieldType,
  buildChooserPrompt,
  describeOperatingModels,
  CHOOSER_SYSTEM_PROMPT,
  type ShapeDataModel,
} from '../demoShape/chooseOperatingModel';
import { OPERATING_MODELS, OPERATING_MODEL_RULES } from '../demoShape/operatingModel';
import type { ChatClient } from '../modelJsonCall';

/** Shift cover: times, a place, people. The data model's own type names, not the spec's. */
const COVERAGE_MODEL: ShapeDataModel = {
  tables: [
    {
      name: 'hygienist',
      purpose: 'a person who can take a shift',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'name', type: 'text' },
        { name: 'mobile', type: 'text', note: 'RESTRICTED. Never shared.' },
      ],
    },
    {
      name: 'gap',
      purpose: 'one unfilled shift',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'office', type: 'text' },
        { name: 'starts_at', type: 'timestamp' },
        { name: 'ends_at', type: 'timestamp' },
        { name: 'status', type: 'enum', note: 'open, offered, filled' },
        { name: 'raw', type: 'json' },
      ],
    },
  ],
};

const PLAN = {
  descriptor: 'Fills tomorrow’s open hygienist shifts before the morning.',
  requirements: [{ id: 'REQ-001', title: 'Detect an open shift within five minutes' }],
  stories: [{ id: 'STORY-001', title: 'See every uncovered shift for tomorrow' }],
};

const GOOD_CLAIM = {
  kind: 'coverage',
  why: 'Every open shift sits on a clock and can only be covered by a person.',
  evidence: [
    { entity: 'gap', field: 'starts_at' },
    { entity: 'gap', field: 'office' },
    { entity: 'hygienist', field: 'name' },
  ],
};

/** A client that answers with each of these in turn, and records what it was asked. */
function fakeClient(answers: unknown[]): ChatClient & { calls: Array<Record<string, unknown>> } {
  const calls: Array<Record<string, unknown>> = [];
  const create = (async (args: Record<string, unknown>) => {
    calls.push(args);
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
    return {
      choices: [{
        message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) },
      }],
    };
  }) as unknown as ChatClient['create'];
  return { create, calls };
}

describe('naming how the business runs', () => {
  it('accepts a claim the data model backs, and says what it read', async () => {
    const client = fakeClient([GOOD_CLAIM]);
    const r = await chooseOperatingModel({ plan: PLAN, dataModel: COVERAGE_MODEL, client });
    expect(r.claim).toEqual(GOOD_CLAIM);
    expect(r.attempts).toBe(1);
    expect(r.problems).toEqual([]);
    expect(r.reason).toContain('coverage');
  });

  it('REFUSES a claim whose evidence names a field that does not exist', async () => {
    // The one that matters. A citation nobody can find is a guess wearing evidence's clothes.
    const client = fakeClient([{ ...GOOD_CLAIM, evidence: [{ entity: 'gap', field: 'promised_at' }] }]);
    const r = await chooseOperatingModel({ plan: PLAN, dataModel: COVERAGE_MODEL, client });
    expect(r.claim).toBeNull();
    expect(r.reason).toContain('promised_at');
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it('REFUSES a kind the cited fields cannot support', async () => {
    /*
     * `coverage` claimed from a status field alone: the records carry times, but the evidence
     * does not cite them, and a claim is paid for with what it cites. This is the check that
     * stops a plausible-sounding description from deciding the shape on its own.
     */
    const client = fakeClient([{
      kind: 'coverage',
      why: 'It sounds like shift cover.',
      evidence: [{ entity: 'gap', field: 'status' }],
    }]);
    const r = await chooseOperatingModel({ plan: PLAN, dataModel: COVERAGE_MODEL, client });
    expect(r.claim).toBeNull();
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it('REFUSES a cited field the data model marks private', async () => {
    // A restricted field holds no value a demo can show, so it cannot be the proof of anything.
    const client = fakeClient([{
      kind: 'catalog',
      why: 'Records are browsed and maintained.',
      evidence: [{ entity: 'hygienist', field: 'mobile' }],
    }]);
    const r = await chooseOperatingModel({ plan: PLAN, dataModel: COVERAGE_MODEL, client });
    expect(r.claim).toBeNull();
  });

  it('spends its one retry on fixing the citation, and accepts the corrected answer', async () => {
    const client = fakeClient([
      { ...GOOD_CLAIM, evidence: [{ entity: 'gap', field: 'nope' }] },
      GOOD_CLAIM,
    ]);
    const r = await chooseOperatingModel({ plan: PLAN, dataModel: COVERAGE_MODEL, client });
    expect(r.claim).toEqual(GOOD_CLAIM);
    expect(r.attempts).toBe(2);
    // And the retry told the model what was wrong, rather than asking the same question twice.
    const second = client.calls[1].messages as Array<{ role: string; content: string }>;
    expect(second[1].content).toContain('rejected');
  });

  it('never asks the model at all when there is no data model to pay with', async () => {
    const client = fakeClient([GOOD_CLAIM]);
    const r = await chooseOperatingModel({ plan: PLAN, dataModel: { tables: [] }, client });
    expect(r.claim).toBeNull();
    expect(r.attempts).toBe(0);
    expect(client.calls).toEqual([]);
    expect(r.reason).toContain('no tables');
  });

  it('returns a refusal rather than throwing when the model itself fails', async () => {
    /*
     * A plan with no stated shape is VALID: the scaffold leads with Today and says it was a
     * default. Turning an upstream outage into a failed build would be worse than that.
     */
    const create = (async () => { throw new Error('socket hang up'); }) as unknown as ChatClient['create'];
    const r = await chooseOperatingModel({ plan: PLAN, dataModel: COVERAGE_MODEL, client: { create } });
    expect(r.claim).toBeNull();
    expect(r.reason).toContain('UpstreamError');
  });

  it('reports every refusal through the log, so a quiet fallback is still visible', async () => {
    const events: string[] = [];
    const client = fakeClient([{ kind: 'coverage', why: 'x', evidence: [{ entity: 'nope', field: 'nope' }] }]);
    await chooseOperatingModel({
      plan: PLAN, dataModel: COVERAGE_MODEL, client, log: (e) => events.push(e),
    });
    expect(events).toContain('sbp_operating_model_refused');
  });
});

describe('what the model is told', () => {
  it('describes all eight kinds, written from the rules rather than retyped', () => {
    /*
     * The drift this closes: a ninth model added to the contract while the prompt still described
     * eight would make the new kind unchoosable, and nothing would fail.
     */
    const described = describeOperatingModels();
    for (const kind of OPERATING_MODELS) expect(described).toContain(kind);
    for (const rule of OPERATING_MODEL_RULES) {
      expect(described).toContain(rule.summary);
      for (const need of rule.needs) expect(described).toContain(need.because);
    }
  });

  it('shows every field with the kind the SPEC will give it, not the data model', () => {
    const prompt = buildChooserPrompt({
      plan: PLAN, entities: entitiesFromDataModel(COVERAGE_MODEL), dataModel: COVERAGE_MODEL,
    });
    // `timestamp` in the data model is `datetime` in a spec, and the rules ask for `datetime`.
    expect(prompt).toContain('starts_at (datetime)');
    expect(prompt).toContain('status (enum)');
    expect(prompt).toContain('mobile (private)');
    // Fields a demo never shows are not offered as evidence.
    expect(prompt).not.toContain('raw (');
    expect(prompt).not.toContain('id (');
  });

  it('sends the business, not the customer', () => {
    /*
     * The descriptor and the requirement titles are what decide the shape. The project name is
     * the organization's name, and `demoSpec/contentPolicy.ts` already treats it as unpublishable,
     * so there is no reason for it to be in a prompt either.
     */
    const prompt = buildChooserPrompt({
      plan: { ...PLAN, descriptor: 'Fills shifts' } as never,
      entities: entitiesFromDataModel(COVERAGE_MODEL),
      dataModel: COVERAGE_MODEL,
    });
    expect(prompt).toContain('Fills shifts');
    expect(prompt).toContain('Detect an open shift within five minutes');
    expect(CHOOSER_SYSTEM_PROMPT).toContain('Never invent a kind');
  });
});

describe('a data model field becomes the kind a spec would give it', () => {
  const names = ['gap', 'hygienist'];

  it.each([
    ['timestamp', { name: 'starts_at', type: 'timestamp' }, 'datetime'],
    ['enum', { name: 'status', type: 'enum', note: 'a, b' }, 'enum'],
    ['boolean', { name: 'urgent', type: 'boolean' }, 'bool'],
    ['number', { name: 'minutes', type: 'number', note: 'target 30 minutes' }, 'number'],
    ['date', { name: 'on', type: 'date' }, 'date'],
    ['text', { name: 'office', type: 'text' }, 'text'],
    ['a ref the note resolves', { name: 'who', type: 'ref', note: 'hygienist' }, 'ref'],
    ['a ref the NAME resolves', { name: 'gap_id', type: 'ref' }, 'ref'],
    ['a ref that resolves to nothing', { name: 'other_id', type: 'ref', note: 'elsewhere' }, 'text'],
    ['a restricted field', { name: 'mobile', type: 'text', note: 'RESTRICTED' }, 'private'],
  ])('maps %s', (_label, field, expected) => {
    expect(specFieldType(field, names)).toBe(expected);
  });

  it.each([['id'], ['json'], ['something_new']])('drops %s, which a demo never shows', (type) => {
    expect(specFieldType({ name: 'x', type }, names)).toBeNull();
  });

  it('builds a view keyed by table, with the dropped fields gone', () => {
    const view = entitiesFromDataModel(COVERAGE_MODEL);
    expect(Object.keys(view).sort()).toEqual(['gap', 'hygienist']);
    expect((view.gap!.fields || []).map((f) => f.key)).toEqual(['office', 'starts_at', 'ends_at', 'status']);
  });

  it('survives a data model that is missing, empty or the wrong type', () => {
    for (const bad of [null, undefined, 42, 'tables', [], {}, { tables: null }, { tables: [{}] }]) {
      expect(() => entitiesFromDataModel(bad)).not.toThrow();
    }
    expect(entitiesFromDataModel({ tables: [{ name: '  ' }] })).toEqual({});
  });
});
