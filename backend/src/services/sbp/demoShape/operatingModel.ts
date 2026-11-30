/**
 * WHAT KIND OF BUSINESS THIS IS, AND THE PROOF.
 *
 * Every demo this system had built before today came out the same shape: a Today screen of
 * tiles, one table per entity, an Approvals queue, an Activity log, a Who does what roster and
 * a Rules page, in navigation groups literally named Work, Records and System. The business
 * only ever changed what sat INSIDE the tables. A dispatch operation, a clinic, a loan book and
 * a shift-cover service all rendered as the same app with different nouns.
 *
 * That is this module's reason to exist. The shape of the app is now a DECLARED, JUSTIFIED
 * claim about how the business runs, carried in the spec as `app.operating_model`, instead of a
 * skeleton the generator assumed.
 *
 * ## The one rule that makes this honest
 *
 * A claim must be paid for with evidence that is already in the spec. `coverage` is not a thing
 * a model may assert because the business sounds like scheduling; it is a thing the spec can
 * SHOW, by carrying demand with a time on it and a roster of people to meet it. Every model in
 * `OPERATING_MODELS` names the evidence that would make it true, `requirementsFor` states it,
 * and `validateOperatingModel` refuses a claim whose evidence does not resolve against the
 * spec's own entities and fields.
 *
 * So a model proposing the shape can choose, but cannot invent. If it says `dispatch` for a
 * business whose records carry no place, the claim is rejected with the reason, and the caller
 * falls back rather than rendering a map of nothing. This is the same discipline the visual
 * layer already uses: a picture is only drawn from data the spec states.
 *
 * ## Why a closed vocabulary rather than free composition
 *
 * Ali's instruction was "we are not chasing designs". A model free to author layouts produces a
 * different app from the same plan twice and cannot be tested. A closed vocabulary of operating
 * models, each with real archetype screens behind it, lets the SHAPE vary with the business
 * while the RENDERING stays deterministic. Judgment where judgment belongs, determinism where
 * rendering belongs.
 *
 * Adding a model to this list is a deliberate act: it needs its evidence rule here and its
 * archetype in the engine, or the contract will refuse every spec that claims it.
 */

/**
 * The kinds of operating model this system can render.
 *
 * Closed on purpose. An unknown value is a contract violation, not a shrug: the engine has no
 * archetype for it and would silently fall back to tables, which is the defect this module was
 * written to end.
 */
export const OPERATING_MODELS = [
  'queue',
  'pipeline',
  'coverage',
  'dispatch',
  'casefile',
  'reconciliation',
  'monitor',
  'catalog',
] as const;

export type OperatingModelKind = (typeof OPERATING_MODELS)[number];

/** A pointer at something the spec already carries: `entity` or `entity.field`. */
export interface EvidencePath {
  /** The entity key, as it appears in `spec.entities`. */
  entity: string;
  /** A field key on that entity. Omitted when the entity itself is the evidence. */
  field?: string;
}

export interface OperatingModelClaim {
  kind: OperatingModelKind;
  /** One sentence, in the business's own words, for why this is how the work runs. */
  why: string;
  /** What in the spec makes the claim true. Never empty: an unevidenced claim is refused. */
  evidence: EvidencePath[];
}

/**
 * What a record has to carry for a claim to stand up.
 *
 * `needs` is read as: at least one field of each listed kind must exist among the cited
 * evidence. `distinctEntities` is the number of separate entities the evidence must span, which
 * is what separates reconciliation (two sources that must agree) from a single-table view.
 */
export interface OperatingModelRule {
  kind: OperatingModelKind;
  label: string;
  /** How this business runs, in one line, for the contract doc and for an error message. */
  summary: string;
  /** Field kinds the evidence must include. Each entry is a set of acceptable field types. */
  needs: ReadonlyArray<{ of: ReadonlyArray<string>; because: string }>;
  distinctEntities: number;
}

/**
 * Field types that mean "this record happens at a time".
 *
 * `datetime` and `date` are the spec's own types. A `text` field is deliberately NOT accepted:
 * a date the engine cannot order is a date it cannot draw on a schedule.
 */
const TIME_FIELDS = ['datetime', 'date'] as const;
/** A place. The spec has no geo type, so a place is a reference to somewhere, or a named one. */
const PLACE_FIELDS = ['ref', 'text', 'geo'] as const;
/** A state a record moves through. Only an enum can be ordered into stages. */
const STAGE_FIELDS = ['enum'] as const;
/** Something measured, which is what a threshold is measured against. */
const MEASURE_FIELDS = ['number', 'meter', 'money'] as const;

export const OPERATING_MODEL_RULES: ReadonlyArray<OperatingModelRule> = [
  {
    kind: 'queue',
    label: 'Decision queue',
    summary: 'Work arrives prepared and waits for a person to release or refuse it.',
    needs: [{ of: STAGE_FIELDS, because: 'a queue needs a state that says what is still waiting' }],
    distinctEntities: 1,
  },
  {
    kind: 'pipeline',
    label: 'Staged pipeline',
    summary: 'Each item moves through named stages, and the question is where things are stuck.',
    needs: [{ of: STAGE_FIELDS, because: 'stages are the enum the items move through' }],
    distinctEntities: 1,
  },
  {
    kind: 'coverage',
    label: 'Coverage',
    summary: 'Demand lands on a calendar and has to be met by people, before it is too late.',
    needs: [
      { of: TIME_FIELDS, because: 'coverage is demand placed on a time' },
      { of: PLACE_FIELDS, because: 'coverage is met by someone, so demand must point at who or where' },
    ],
    distinctEntities: 2,
  },
  {
    kind: 'dispatch',
    label: 'Dispatch',
    summary: 'Jobs have a place and a time, and resources move between them.',
    needs: [
      { of: TIME_FIELDS, because: 'a dispatch job happens at a time' },
      { of: PLACE_FIELDS, because: 'a dispatch job happens somewhere' },
    ],
    distinctEntities: 2,
  },
  {
    kind: 'casefile',
    label: 'Case file',
    summary: 'One subject gathers documents, events and decisions over its life.',
    needs: [
      { of: ['ref'], because: 'everything in a case file hangs off the subject it belongs to' },
      { of: TIME_FIELDS, because: 'a case file is read in the order things happened' },
    ],
    distinctEntities: 2,
  },
  {
    kind: 'reconciliation',
    label: 'Reconciliation',
    summary: 'Two records of the same truth must agree, and the exceptions are the work.',
    needs: [{ of: ['ref'], because: 'reconciliation needs the key that joins the two sides' }],
    distinctEntities: 2,
  },
  {
    kind: 'monitor',
    label: 'Monitor',
    summary: 'Signals run continuously against thresholds, and breaches raise the alarm.',
    needs: [
      { of: MEASURE_FIELDS, because: 'a threshold is measured against a number' },
      { of: TIME_FIELDS, because: 'a signal is a measurement at a time' },
    ],
    distinctEntities: 1,
  },
  {
    kind: 'catalog',
    label: 'Catalog',
    summary: 'Records are browsed and maintained; there is no flow through them.',
    needs: [],
    distinctEntities: 1,
  },
];

export function requirementsFor(kind: OperatingModelKind): OperatingModelRule {
  const rule = OPERATING_MODEL_RULES.find((r) => r.kind === kind);
  if (!rule) {
    // Unreachable through the type, reachable through JSON. A spec is untrusted input.
    throw new Error(`no rule for operating model "${kind}"`);
  }
  return rule;
}

/** The shape this module needs from a spec. Deliberately minimal so tests can build one. */
export interface SpecFieldView {
  key: string;
  type?: string;
}
export interface SpecEntityView {
  fields?: SpecFieldView[];
}
export type SpecEntitiesView = Record<string, SpecEntityView | undefined>;

export interface OperatingModelProblem {
  path: string;
  message: string;
}

/**
 * Check a claim against the spec that carries it.
 *
 * Returns every problem rather than the first, because a caller that is going to fall back
 * deserves to know all of what was wrong, and because a single message leads to a single fix
 * and a second rejection.
 *
 * A claim is good when: the kind is known, the sentence is present, every cited path resolves
 * to a real entity and field, the evidence spans enough separate entities, and every field kind
 * the rule requires is present among the cited fields.
 */
export function validateOperatingModel(
  claim: unknown,
  entities: SpecEntitiesView,
): OperatingModelProblem[] {
  const problems: OperatingModelProblem[] = [];
  const push = (path: string, message: string) => problems.push({ path, message });

  if (!claim || typeof claim !== 'object') {
    push('app.operating_model', 'must be an object stating kind, why and evidence');
    return problems;
  }
  const c = claim as Partial<OperatingModelClaim>;

  if (!c.kind || !(OPERATING_MODELS as readonly string[]).includes(c.kind)) {
    push(
      'app.operating_model.kind',
      `must be one of: ${OPERATING_MODELS.join(', ')}. Got ${JSON.stringify(c.kind)}`,
    );
    // Without a known kind there is no rule to check the evidence against, so stop here.
    return problems;
  }
  if (typeof c.why !== 'string' || c.why.trim().length === 0) {
    push('app.operating_model.why', 'must say in one sentence why the business runs this way');
  }

  const evidence = Array.isArray(c.evidence) ? c.evidence : [];
  if (evidence.length === 0) {
    push(
      'app.operating_model.evidence',
      'must cite what in the spec makes this true. A claim with no evidence is an assertion.',
    );
  }

  /*
   * Resolve every citation before judging the rule.
   *
   * A path that does not resolve is the single most important thing this function catches: it
   * is the model naming a field the business does not have, which is how a map of nothing or a
   * schedule with no times would reach a client.
   */
  const resolved: Array<{ entity: string; field?: SpecFieldView }> = [];
  evidence.forEach((ref, i) => {
    const at = `app.operating_model.evidence[${i}]`;
    if (!ref || typeof ref !== 'object' || typeof ref.entity !== 'string') {
      push(at, 'must name an entity, and may name one of its fields');
      return;
    }
    const entity = entities[ref.entity];
    if (!entity) {
      push(at, `entity "${ref.entity}" is not in this spec`);
      return;
    }
    if (ref.field === undefined) {
      resolved.push({ entity: ref.entity });
      return;
    }
    const field = (entity.fields || []).find((f) => f.key === ref.field);
    if (!field) {
      push(at, `"${ref.entity}" has no field "${ref.field}"`);
      return;
    }
    /*
     * A RESTRICTED field proves nothing, for any kind.
     *
     * Caught by a chooser test: `catalog` asks only for a citation that resolves, so a claim
     * backed by nothing but a private phone number was accepted. A private field is shown as
     * withheld on every screen and carries no sample value, so a shape resting on one rests on
     * something the viewer will never see. The prompt already forbids it; this is the part that
     * does not depend on the model reading carefully.
     */
    if (field.type === 'private') {
      push(at, `"${ref.entity}.${ref.field}" is private, so it shows no value a shape could rest on`);
      return;
    }
    resolved.push({ entity: ref.entity, field });
  });

  const rule = requirementsFor(c.kind);

  const entityCount = new Set(resolved.map((r) => r.entity)).size;
  if (entityCount < rule.distinctEntities) {
    push(
      'app.operating_model.evidence',
      `${rule.label} spans ${rule.distinctEntities} separate records; the evidence cites ${entityCount}`,
    );
  }

  const citedTypes = new Set(
    resolved.map((r) => r.field?.type).filter((t): t is string => typeof t === 'string'),
  );
  for (const need of rule.needs) {
    if (!need.of.some((t) => citedTypes.has(t))) {
      push(
        'app.operating_model.evidence',
        `${rule.label} needs a ${need.of.join(' or ')} field, because ${need.because}`,
      );
    }
  }

  return problems;
}
