/**
 * planFormFactor — what the plan says it is building.
 *
 * The defect this field exists to prevent is not a crash, it is a CONFIDENT GUESS: a plan that
 * reads as though somebody chose "web application" when nobody was ever asked. So most of what is
 * pinned here is the distinction between three states that look alike in a falsy test and mean
 * completely different things:
 *
 *   absent      → the plan predates the field; we never asked
 *   undecided   → we asked, the brief did not say
 *   a real kind → somebody decided
 *
 * The autonomy-metrics work on 2026-12-09 shipped the same lesson one layer down (`(x || 0) * 100`
 * turning a null into a measured 0%). These tests are the version of that lesson that fails loudly
 * if the next person reaches for `if (!ff)`.
 */
import {
  FORM_FACTORS,
  FORM_FACTOR_LABELS,
  FORM_FACTOR_NOT_ESTABLISHED,
  FormFactorKind,
  PlanFormFactor,
  formFactorLabel,
  isFormFactorDecided,
  isFormFactorKind,
  parseFormFactor,
  FORM_FACTOR_JSON_SCHEMA,
} from '../planFormFactor';
import { BUILD_PLAN_JSON_SCHEMA, BuildPlan } from '../planContract';

const decided = (kind: FormFactorKind, also: FormFactorKind[] = [], note: string | null = null)
  : PlanFormFactor => ({ kind, also, note });

describe('the three states are never collapsed', () => {
  it('absent is "not established", which is not the same as undecided', () => {
    expect(formFactorLabel(undefined)).toBe(FORM_FACTOR_NOT_ESTABLISHED);
    expect(formFactorLabel(null)).toBe(FORM_FACTOR_NOT_ESTABLISHED);
    expect(formFactorLabel(decided('undecided'))).toBe('Not decided yet');
    // The whole point: the two render differently.
    expect(formFactorLabel(null)).not.toBe(formFactorLabel(decided('undecided')));
  });

  it('neither absent nor undecided counts as a decision', () => {
    expect(isFormFactorDecided(undefined)).toBe(false);
    expect(isFormFactorDecided(null)).toBe(false);
    expect(isFormFactorDecided(decided('undecided'))).toBe(false);
    expect(isFormFactorDecided(decided('web_app'))).toBe(true);
  });

  it('every real kind counts as decided, so the list cannot rot', () => {
    for (const kind of FORM_FACTORS) {
      expect(isFormFactorDecided(decided(kind))).toBe(kind !== 'undecided');
    }
  });
});

describe('labels', () => {
  it('every kind has a human label, or a reader sees a snake_case identifier', () => {
    for (const kind of FORM_FACTORS) {
      expect(FORM_FACTOR_LABELS[kind]).toBeTruthy();
      expect(FORM_FACTOR_LABELS[kind]).not.toMatch(/_/);
    }
  });

  it('a single surface reads as one phrase', () => {
    expect(formFactorLabel(decided('web_app'))).toBe('Web application');
  });

  it('a second surface is named, because a two-surface product must not read as one', () => {
    expect(formFactorLabel(decided('web_app', ['mobile_app'])))
      .toBe('Web application, plus Mobile app');
  });

  it('the primary kind repeated in `also` is not said twice', () => {
    expect(formFactorLabel(decided('web_app', ['web_app']))).toBe('Web application');
  });

  it('`undecided` inside `also` is dropped rather than rendered as a surface', () => {
    expect(formFactorLabel(decided('web_app', ['undecided']))).toBe('Web application');
  });
});

describe('parsing values that arrive from stored JSON', () => {
  it('reads a well-formed value', () => {
    expect(parseFormFactor({ kind: 'mobile_app', also: [], note: 'field staff' }))
      .toEqual({ kind: 'mobile_app', also: [], note: 'field staff' });
  });

  /**
   * The failure path, and the reason this function returns null instead of a default. A default
   * would mint a product decision nobody made, which is the exact defect the field exists to
   * prevent — so every malformed shape must degrade to "not established".
   */
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'web_app'],
    ['an array', ['web_app']],
    ['an unknown kind', { kind: 'desktop_app', also: [], note: null }],
    ['a missing kind', { also: [], note: null }],
    ['a numeric kind', { kind: 7, also: [], note: null }],
  ])('refuses %s rather than defaulting', (_label, value) => {
    expect(parseFormFactor(value)).toBeNull();
  });

  it('survives a malformed `also` without losing the decision', () => {
    expect(parseFormFactor({ kind: 'portal', also: 'mobile_app', note: null }))
      .toEqual({ kind: 'portal', also: [], note: null });
  });

  it('drops unknown members of `also` instead of rejecting the whole value', () => {
    expect(parseFormFactor({ kind: 'portal', also: ['mobile_app', 'fax'], note: null }))
      .toEqual({ kind: 'portal', also: ['mobile_app'], note: null });
  });

  it('treats a blank note as no note, so an empty string never renders as nuance', () => {
    expect(parseFormFactor({ kind: 'web_app', also: [], note: '   ' })?.note).toBeNull();
  });

  it('round-trips, so reading a stored plan and writing it back changes nothing', () => {
    const value = decided('web_app', ['mobile_app'], 'capture on the phone');
    expect(parseFormFactor(JSON.parse(JSON.stringify(value)))).toEqual(value);
    expect(parseFormFactor(parseFormFactor(value))).toEqual(value);
  });
});

describe('the type guard', () => {
  it.each([...FORM_FACTORS])('accepts %s', (kind) => {
    expect(isFormFactorKind(kind)).toBe(true);
  });

  it.each([['', ''], ['unknown', 'desktop'], ['a number', 7], ['null', null], ['an object', {}]])(
    'rejects %s', (_label, value) => { expect(isFormFactorKind(value)).toBe(false); },
  );
});

describe('schema and type agree', () => {
  it('the plan schema carries form_factor, or the model can never emit it', () => {
    const schema = BUILD_PLAN_JSON_SCHEMA as any;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.form_factor).toBeDefined();
    // Strict structured output: every property must also be required.
    expect(schema.required).toContain('form_factor');
  });

  it('the schema fragment is the same object, not a copy that can drift', () => {
    expect((BUILD_PLAN_JSON_SCHEMA as any).properties.form_factor).toBe(FORM_FACTOR_JSON_SCHEMA);
  });

  it('the schema enum matches the TypeScript union exactly', () => {
    const s = FORM_FACTOR_JSON_SCHEMA as any;
    expect([...s.properties.kind.enum].sort()).toEqual([...FORM_FACTORS].sort());
    expect([...s.properties.also.items.enum].sort()).toEqual([...FORM_FACTORS].sort());
  });

  it('every field of PlanFormFactor is representable under additionalProperties:false', () => {
    const s = FORM_FACTOR_JSON_SCHEMA as any;
    const sample: PlanFormFactor = decided('web_app', ['mobile_app'], 'note');
    expect(Object.keys(s.properties).sort()).toEqual(Object.keys(sample).sort());
    expect([...s.required].sort()).toEqual(Object.keys(sample).sort());
  });

  it('note is nullable in the schema, because null is the common case', () => {
    expect((FORM_FACTOR_JSON_SCHEMA as any).properties.note.type).toEqual(['string', 'null']);
  });

  it('`undecided` is in the vocabulary, or the model must guess', () => {
    expect(FORM_FACTORS).toContain('undecided');
  });
});

describe('a plan without the field still type-checks and still reads honestly', () => {
  it('a legacy plan is "not established", not a web app', () => {
    const legacy: BuildPlan = {
      project_name: 'Legacy', descriptor: 'built before the field existed',
      requirements: [], releases: [], stories: [],
    };
    expect(legacy.form_factor).toBeUndefined();
    expect(formFactorLabel(legacy.form_factor)).toBe(FORM_FACTOR_NOT_ESTABLISHED);
    expect(isFormFactorDecided(legacy.form_factor)).toBe(false);
  });
});
