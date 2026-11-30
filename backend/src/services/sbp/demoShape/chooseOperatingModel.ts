/**
 * NAME HOW THE BUSINESS RUNS, AND PAY FOR IT WITH EVIDENCE.
 *
 * This is the judgment half of the fix for every demo coming out as the same app with different
 * nouns. `operatingModel.ts` made the shape a declared, evidenced claim and `shapeToScreens.ts`
 * turns a claim into screens, but until now the claim had to be written into the plan by hand,
 * so in practice no plan carried one and every demo still led with Today.
 *
 * ## The division of labour, which is the whole architecture
 *
 * A MODEL names the shape, because "is this business a queue or a pipeline" is a reading of what
 * the business does, and no rule over table names can do it honestly. The ENGINE renders it,
 * deterministically, from a closed vocabulary of eight kinds. So the judgment is in one bounded
 * call and the pixels are in code, rather than a model being asked to invent a layout.
 *
 * ## A proposer may choose the shape. It may not invent one.
 *
 * Every answer is resolved against the student's own data model before it is accepted:
 * `validateOperatingModel` checks that each citation names a table and field that exist and that
 * the field kinds the claimed model requires are actually present. A claim for `coverage` over
 * records with nothing on a clock is refused with the reason, and the refusal is the ANSWER, not
 * an error: `claim: null` with a stated reason, which the scaffold reports as
 * `shape: NOT applied`. A guess here would be the defect wearing a different hat.
 *
 * ## What is sent to the model, and what is not
 *
 * The descriptor, the requirement and story titles, and the tables with their field names and
 * kinds. NOT the project name, and not the student's intake text: neither helps decide how work
 * flows, and the narrower input is the one that cannot leak. A field the data model marks
 * RESTRICTED is shown as private and carries no values, so it cannot be cited as evidence.
 *
 * Pure except for the one bounded model call, which the caller may replace with a fake client.
 */
import {
  OPERATING_MODELS,
  OPERATING_MODEL_RULES,
  validateOperatingModel,
  type OperatingModelClaim,
  type OperatingModelKind,
  type OperatingModelProblem,
  type SpecEntitiesView,
} from './operatingModel';
import {
  modelJsonCall, defaultClient, ModelCallError, type ChatClient,
} from '../modelJsonCall';

/** The shape STORY-000 writes to `command-center/data-model.json`. Only what is read here. */
export interface DataModelField {
  name?: string;
  type?: string;
  note?: string;
}
export interface DataModelTable {
  name?: string;
  purpose?: string;
  fields?: DataModelField[];
}
export interface ShapeDataModel {
  tables?: DataModelTable[];
}

/** The plan, narrowed to what naming a shape actually needs. */
export interface ShapePlanView {
  descriptor?: string;
  requirements?: Array<{ id?: string; title?: string; statement?: string }>;
  stories?: Array<{ id?: string; title?: string }>;
}

export interface ChooseOperatingModelInput {
  plan: ShapePlanView;
  dataModel: unknown;
  correlationId?: string | null;
  model?: string;
  client?: ChatClient;
  log?: (event: string, outcome: 'success' | 'failure', ctx: Record<string, unknown>) => void;
}

export interface ChooseOperatingModelResult {
  /** The accepted claim, or null. Null is an answer, not a crash. */
  claim: OperatingModelClaim | null;
  /** Why there is a claim, or why there is not. Never empty, because nothing here is silent. */
  reason: string;
  /** What was wrong with the model's answer, when it was refused. */
  problems: OperatingModelProblem[];
  /** Model calls spent. 0 means the model was never asked. */
  attempts: number;
}

export const CHOOSER_MODEL = 'gpt-4.1';

/*
 * HOW A DATA MODEL FIELD BECOMES A SPEC FIELD KIND.
 *
 * Mirrors `scaffold-demo-spec.mjs`'s own `fieldOf`, because the claim has to be true of the SPEC
 * the scaffold will write, not of the data model it was written from. Validating `timestamp`
 * against a rule that asks for `datetime` would refuse every honest coverage claim.
 *
 * Deliberately simpler than `fieldOf` in three places, none of which can change a validation
 * outcome: enum VALUES and tones are not computed (only the kind `enum` matters), a number with a
 * stated ceiling stays `number` rather than becoming `meter` (the measure rule accepts either),
 * and `nullable` is dropped. A RESTRICTED field becomes `private`, which is NOT cosmetic: it is
 * what stops a restricted field being cited as the evidence for a shape.
 */
const PASS_THROUGH = ['date', 'time', 'text'];

export function specFieldType(
  field: DataModelField,
  tableNames: string[],
): string | null {
  const note = field.note || '';
  const type = field.type || '';
  if (/RESTRICTED/i.test(note)) return 'private';
  if (type === 'ref') {
    // The scaffold's own rule: the note names the table, or the field name contains it.
    const first = note.split(/[\s,]/)[0];
    const named = tableNames.find((n) => n === first)
      || tableNames.filter((n) => (field.name || '').includes(n)).sort((a, b) => b.length - a.length)[0];
    return named ? 'ref' : 'text';
  }
  if (type === 'enum') return 'enum';
  if (type === 'boolean') return 'bool';
  if (type === 'timestamp') return 'datetime';
  if (type === 'number') return 'number';
  if (PASS_THROUGH.indexOf(type) >= 0) return type;
  // `id`, `json` and anything unknown are not shown in a demo, so they cannot be evidence.
  return null;
}

/**
 * The entity view the validator checks a claim against.
 *
 * Built from the data model rather than from a spec, because the claim is made BEFORE any spec
 * exists: it goes into the plan, and the scaffold reads it when it writes the spec.
 */
export function entitiesFromDataModel(dataModel: unknown): SpecEntitiesView {
  const model = (dataModel && typeof dataModel === 'object' ? dataModel : {}) as ShapeDataModel;
  const tables = (model.tables || []).filter((t) => t && typeof t.name === 'string' && t.name.trim());
  const names = tables.map((t) => String(t.name));
  const view: SpecEntitiesView = {};
  for (const table of tables) {
    const fields = (table.fields || [])
      .filter((f) => f && typeof f.name === 'string' && f.name.trim())
      .map((f) => ({ key: String(f.name), type: specFieldType(f, names) }))
      .filter((f): f is { key: string; type: string } => f.type !== null);
    view[String(table.name)] = { fields };
  }
  return view;
}

/**
 * The eight kinds and what each one has to show, written from `OPERATING_MODEL_RULES`.
 *
 * Generated rather than retyped, so a ninth model cannot be added to the contract and leave the
 * prompt describing eight. The rules already carry a `because` for each requirement, in words
 * written to be read, which is exactly what a prompt needs.
 */
export function describeOperatingModels(): string {
  return OPERATING_MODEL_RULES.map((rule) => {
    const needs = rule.needs.length
      ? rule.needs.map((n) => `a field of kind ${n.of.join(' or ')} (${n.because})`).join('; and ')
      : 'any citation that resolves';
    const span = rule.distinctEntities > 1
      ? ` Evidence must span at least ${rule.distinctEntities} different tables.`
      : '';
    return `- ${rule.kind}: ${rule.summary}\n  To claim it, cite ${needs}.${span}`;
  }).join('\n');
}

/** The tables, as the model sees them: names, purposes, field names and field kinds. */
export function describeDataModel(entities: SpecEntitiesView, model: ShapeDataModel): string {
  return (model.tables || [])
    .filter((t) => t && t.name && entities[String(t.name)])
    .map((t) => {
      const fields = (entities[String(t.name)]!.fields || [])
        .map((f) => `${f.key} (${f.type})`)
        .join(', ');
      const purpose = t.purpose ? `: ${t.purpose}` : '';
      return `- ${t.name}${purpose}\n  fields: ${fields || 'none a demo would show'}`;
    })
    .join('\n');
}

export const CHOOSER_SYSTEM_PROMPT = [
  'You read a software build plan and its data model and name HOW THE BUSINESS RUNS.',
  '',
  'You are not designing screens. You are answering one question: what is the shape of the work?',
  'A dispatch operation, a dental practice and a loan book are three different businesses, and a',
  'demo that renders all three as the same table of records teaches a viewer nothing.',
  '',
  'Rules you cannot break:',
  '1. Choose exactly one kind from the list you are given. Never invent a kind.',
  '2. Cite evidence that is ALREADY IN THE DATA MODEL. Every citation names a table and a field',
  '   that exist, spelled exactly as given. A citation you cannot find is a wrong answer.',
  '3. The kind you choose must be one the cited fields can support. If the records carry nothing',
  '   on a clock, the business is not coverage, however much its description sounds like it.',
  '4. Never cite a field whose kind is "private". It carries no value a demo can show.',
  '5. Say why in ONE sentence, in the language of the business, not of software.',
  '',
  'If more than one kind fits, choose the one that answers the question a person in this business',
  'opens the app to ask.',
].join('\n');

export function buildChooserPrompt(input: {
  plan: ShapePlanView;
  entities: SpecEntitiesView;
  dataModel: ShapeDataModel;
}): string {
  const { plan } = input;
  const titles = (plan.requirements || [])
    .map((r) => (r && (r.title || r.statement)) || '')
    .filter(Boolean)
    .slice(0, 20);
  const stories = (plan.stories || [])
    .map((s) => (s && s.title) || '')
    .filter(Boolean)
    .slice(0, 20);

  return [
    `What this system is for: ${plan.descriptor || 'not stated'}`,
    '',
    titles.length ? `What it has to do:\n${titles.map((t) => `- ${t}`).join('\n')}` : '',
    '',
    stories.length ? `The work it was broken into:\n${stories.map((t) => `- ${t}`).join('\n')}` : '',
    '',
    `The data model, with each field's kind in brackets:\n${describeDataModel(input.entities, input.dataModel)}`,
    '',
    `The kinds you may choose from:\n${describeOperatingModels()}`,
    '',
    'Name the one kind this business runs on, say why in one sentence, and cite the fields that',
    'make it true.',
  ].filter((part) => part !== '').join('\n');
}

/*
 * Structured output, strict. Every citation names a field rather than allowing an entity on its
 * own: the contract permits entity-only evidence, but strict mode requires every property, and
 * every table has fields, so nothing honest is excluded by asking for one.
 */
const CLAIM_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'why', 'evidence'],
  properties: {
    kind: { type: 'string', enum: [...OPERATING_MODELS] },
    why: { type: 'string' },
    evidence: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['entity', 'field'],
        properties: { entity: { type: 'string' }, field: { type: 'string' } },
      },
    },
  },
};

const isStructurallyClaim = (v: unknown): v is OperatingModelClaim => {
  if (!v || typeof v !== 'object') return false;
  const c = v as Partial<OperatingModelClaim>;
  if (!c.kind || !OPERATING_MODELS.includes(c.kind as OperatingModelKind)) return false;
  if (typeof c.why !== 'string' || !c.why.trim()) return false;
  return Array.isArray(c.evidence) && c.evidence.length > 0
    && c.evidence.every((e) => e && typeof e.entity === 'string' && e.entity.trim());
};

/**
 * Ask for the shape, and accept it only if the data model backs it.
 *
 * The evidence check lives INSIDE the shape predicate on purpose. `modelJsonCall` spends its one
 * retry on an answer its predicate rejected, so putting the resolution there means the retry is
 * spent fixing a citation that does not exist, which is the mistake worth one more call. A
 * structurally valid answer that cites nothing real would otherwise be accepted and then thrown
 * away afterwards, wasting the retry on nothing.
 */
export async function chooseOperatingModel(
  input: ChooseOperatingModelInput,
): Promise<ChooseOperatingModelResult> {
  const log = input.log || (() => {});
  const model = input.model || CHOOSER_MODEL;
  const dataModel = (input.dataModel && typeof input.dataModel === 'object'
    ? input.dataModel : {}) as ShapeDataModel;
  const entities = entitiesFromDataModel(dataModel);

  const names = Object.keys(entities);
  if (!names.length) {
    const reason = 'the data model names no tables, so no claim could be paid for';
    log('sbp_operating_model_skipped', 'failure', { reason });
    return { claim: null, reason, problems: [], attempts: 0 };
  }

  /*
   * The last refusal is kept so the caller is told WHICH citation failed, not just that one did.
   * `modelJsonCall` reports a contract violation without the detail, because its retry message
   * is fixed at call time; this closure is how the detail survives.
   */
  let lastProblems: OperatingModelProblem[] = [];
  const accepts = (v: unknown): v is OperatingModelClaim => {
    if (!isStructurallyClaim(v)) {
      lastProblems = [{ path: 'app.operating_model', message: 'not a claim: kind, why and evidence are all required' }];
      return false;
    }
    lastProblems = validateOperatingModel(v, entities);
    return lastProblems.length === 0;
  };

  try {
    const result = await modelJsonCall<OperatingModelClaim>({
      schemaName: 'operating_model_claim',
      schema: CLAIM_JSON_SCHEMA as unknown as Record<string, unknown>,
      systemPrompt: CHOOSER_SYSTEM_PROMPT,
      userPrompt: buildChooserPrompt({ plan: input.plan, entities, dataModel }),
      isShaped: accepts,
      shapeProblem: 'the claim did not resolve against the data model. Every evidence entry must '
        + 'name a table and a field spelled exactly as given, the kind you choose must be '
        + 'supported by the kinds of the fields you cite, and no cited field may be private',
      model,
      client: input.client || defaultClient('sbp_operating_model'),
      eventPrefix: 'sbp_operating_model',
      log: (event, outcome, ctx) => log(event, outcome, { ...ctx, correlation_id: input.correlationId ?? null }),
      describe: (v) => ({ kind: v.kind, citations: v.evidence.length }),
    });
    return {
      claim: result.value,
      reason: `the plan and data model read as ${result.value.kind}`,
      problems: [],
      attempts: result.attempts,
    };
  } catch (err) {
    /*
     * A refusal is the ANSWER here, not an exception to propagate. The caller's job is to write a
     * plan, and a plan with no stated shape is valid: the scaffold falls back to the old skeleton
     * and says so. Turning a model's bad guess into a failed build would be worse than a demo
     * that leads with Today.
     */
    const cls = err instanceof ModelCallError ? err.errorClass : 'UnknownError';
    const detail = lastProblems.length
      ? lastProblems.map((p) => `${p.path}: ${p.message}`).join('; ')
      : (err instanceof Error ? err.message : String(err));
    const reason = `no shape was accepted (${cls}): ${detail}`;
    log('sbp_operating_model_refused', 'failure', {
      error_class: cls,
      problems: lastProblems.length,
      correlation_id: input.correlationId ?? null,
    });
    return { claim: null, reason, problems: lastProblems, attempts: 0 };
  }
}
