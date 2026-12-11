/**
 * demo-spec v2 - the SHAPE contract for a connected demo.
 *
 * ## What changed from v1, and why
 *
 * v1 (`demoKitAssets/DEMO_SPEC_CONTRACT.md`) logs an action with a flat `who: 'agent' | 'human'`
 * and a free-text line. The Agentic UX Trust Design Standard v1.0 names that as gap 2 of 10: a
 * demo cannot show accountable work if "an agent" is the whole of its answer to who acted.
 *
 * v2 therefore requires, for every event:
 *   - a STRUCTURED actor (type, id, label, verified) and a named `human_owner_id`, so there is
 *     always a person accountable for an agent's action;
 *   - CAUSAL fields (`work_id`, `trace_id`, `parent_event_id`) so a handoff can be traced rather
 *     than inferred from timestamps;
 *   - EVIDENCE and POLICY references, so "why" is a pointer and not a sentence;
 *   - the full ACTION LIFECYCLE, because the standard's hard gate is that no action may be
 *     claimed complete when it is not, and a vocabulary with only "done" cannot express that.
 *
 * ## Why `environment` is required and `production` is refused
 *
 * The one separation this whole step rests on: the demo is fictional, the Command Center is
 * actual state. A spec that could describe itself as production would let a simulated screen be
 * labelled live execution, which is the standard's "no fake metrics presented as live data" hard
 * gate. Refusing it in the type system is cheaper than remembering it in a prompt.
 *
 * Pure. No I/O.
 */
import { z } from 'zod';
import { OPERATING_MODELS } from '../demoShape/operatingModel';
import { ATTENTION_MODELS, ATTENTION_SIGNALS } from '../demoShape/attentionModel';
import { REGISTER_KINDS } from '../demoShape/designRegisters';
import { LEADS, archetypeSupported, type ShapeEntity, type ShapeKind } from '../demoScaffold/shapeToScreens';

/** The seven states an action can be in. `done` is deliberately NOT one of them. */
export const ACTION_LIFECYCLE = [
  'proposed',
  'queued',
  'executing',
  'succeeded',
  'failed',
  'canceled',
  'reverted',
] as const;
export type ActionLifecycle = (typeof ACTION_LIFECYCLE)[number];

/** Autonomy is attached to an ACTION, never to an agent as a personality trait. */
export const AUTONOMY_TIERS = ['A0', 'A1', 'A2', 'A3', 'A4'] as const;

export const RISK_LEVELS = ['low', 'medium', 'high'] as const;

/**
 * Only environments a DEMO may claim. `production` is absent on purpose: see the header.
 * Keeping this as a literal union rather than a string with a refinement means the refusal is
 * visible in the type, not only at runtime.
 */
export const DEMO_ENVIRONMENTS = ['demo', 'sandbox', 'simulation'] as const;

const ActorSchema = z.object({
  type: z.enum(['agent', 'human', 'system']),
  /** Stable id, so two actions by the same agent are provably the same agent. */
  id: z.string().min(1),
  label: z.string().min(1),
  /**
   * Whether the actor's identity was established server-side. The standard requires actor
   * identity be verified rather than asserted; a demo cannot verify anything, so it must be
   * able to say so rather than implying a guarantee it does not have.
   */
  verified: z.boolean(),
});

const ApprovalSchema = z.object({
  required: z.boolean(),
  status: z.enum(['pending', 'granted', 'denied', 'not_required']),
  assigned_to: z.string().nullable(),
});

export const DemoEventSchema = z.object({
  event_id: z.string().min(1),
  occurred_at: z.string().min(1),
  work_id: z.string().min(1),
  trace_id: z.string().min(1),
  parent_event_id: z.string().nullable(),

  actor: ActorSchema,
  /** The accountable person. Required even when the actor IS a human, so it is never ambiguous. */
  human_owner_id: z.string().min(1),

  action: z.string().min(1),
  status: z.enum(ACTION_LIFECYCLE),
  risk_level: z.enum(RISK_LEVELS),
  autonomy_tier: z.enum(AUTONOMY_TIERS),

  /** Why, in one line. Narrative, and explicitly NOT audit truth on its own. */
  reason_summary: z.string().min(1),
  evidence_refs: z.array(z.string()),
  policy_refs: z.array(z.string()),

  approval: ApprovalSchema,
  side_effects: z.array(z.string()),
  reversible: z.boolean(),
  recovery_ref: z.string().nullable(),

  environment: z.enum(DEMO_ENVIRONMENTS),
});

export type DemoEvent = z.infer<typeof DemoEventSchema>;

export const DemoSpecSchema = z.object({
  schema_version: z.literal(2),
  environment: z.enum(DEMO_ENVIRONMENTS),
  app: z.object({
    name: z.string().min(1),
    descriptor: z.string(),
    persona: z.object({ name: z.string(), role: z.string() }),

    /*
     * AND THREE MORE THE SCAFFOLD WAS WRITING INTO THE VOID, same mechanism as the five below.
     *
     * `clock` is the spec's own words for the moment it depicts, and the engine prefers it over
     * anything it can derive: "`app.clock` is the spec's own words for its moment and wins", says
     * the comment next to the code that reads it. Stripped, so no published demo ever won.
     *
     * `command_center_href` is the link back out of the demo. This one has a paper trail: the
     * visual audit has been failing check G8 on all ten screens, and the finding was recorded as
     * "no app.command_center_href in the live spec". True, and the reason was never the live spec.
     * The scaffold writes `../index.html` every time.
     *
     * `log` tells the engine which entity and which fields the activity feed is built from, so a
     * person acting in the demo sees their own action appear. Stripped, `logEvent` returns at its
     * first line and the feed never moves.
     */
    clock: z.string().optional(),
    command_center_href: z.string().optional(),
    log: z.object({
      entity: z.string().min(1),
      time: z.string().min(1),
      actor: z.string().min(1),
      kind: z.string().min(1),
      text: z.string().min(1),
      link: z.string().optional(),
    }).optional(),
    /**
     * The accent, DECLARED, because for months it was not.
     *
     * The scaffold writes one, `platformBuild/prompts.ts` instructs the agent to set one, and the
     * engine's `boot()` reads `SPEC.app.accent` and sets `--accent` from it. Three producers and
     * one consumer, and this closed object in between that had never been told the field exists,
     * so Zod stripped it and the store persisted the parsed spec without it. The colour was right
     * in the student's folder and in `standalone.html`, which read the spec off disk and never meet
     * this contract, and it was the engine default on every link anyone shared. The measured claim
     * "28 tokens, exactly one of which varies per business" was therefore too generous about the
     * route that matters: on a published demo, zero of them varied.
     *
     * Optional, because a spec that states no colour should get the engine's own, which is the
     * behaviour every existing demo already has.
     */
    accent: z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/).optional(),
    /**
     * THE DESIGN, as the tokens the engine already defines.
     *
     * Additive and optional on purpose: a spec with no `design` renders byte for byte what it
     * renders today, which is the property that makes a change to every published demo's
     * appearance safe to ship. A spec WITH one gets a measurably different room.
     *
     * Both halves are closed. The name must be one of the 28 custom properties the stylesheet
     * actually defines, and the value must match that token's grammar: a plain hex colour, or the
     * NAME of one of the typeface stacks the engine carries. Neither is cosmetic strictness. These
     * values end up in CSS custom properties, which are substituted wherever `var()` appears, so an
     * open map of name to string would be a stylesheet injection point with a feature's name on it.
     * See `demoShape/designTokens.ts`; `validateDesign` runs at `persistConnectedDemoSpec` beside
     * the two claim validators, and refuses with the offending token named rather than dropping it.
     *
     * A typeface is chosen by NAME from a closed list, never given as a font stack. Embedding or
     * self-hosting a face is a decision Ali owns and has not made; every stack in that list is
     * built from faces already on the machines these demos are read on, so a choice adds no
     * network request, no font bytes and no licence.
     */
    design: z.record(z.string(), z.string()).optional(),
    /**
     * How this business actually runs, and the proof.
     *
     * ADDITIVE AND OPTIONAL, like every field added to this contract after v2 shipped: a spec
     * written before this existed still parses, and the engine falls back to the shape it
     * always used. What it buys is that a spec which DOES carry it is claiming something
     * checkable, and `validateOperatingModel` refuses a claim whose evidence does not resolve
     * against this spec's own entities and fields.
     *
     * Zod only checks the shape here. The evidence check needs the entities, which is why it
     * lives in `demoShape/operatingModel.ts` and runs in `connectedDemoStore`'s
     * `persistConnectedDemoSpec`, beside the content policy, rather than inside this schema.
     *
     * That sentence used to say it "runs at the same boundary as the content policy" while the
     * function had no caller anywhere. A comment that states an intention in the present tense is
     * indistinguishable from one that states a fact, and this one cost a reader nothing only
     * because nobody had relied on it yet.
     */
    operating_model: z
      .object({
        kind: z.enum(OPERATING_MODELS),
        why: z.string().min(1),
        evidence: z
          .array(z.object({ entity: z.string().min(1), field: z.string().min(1).optional() }))
          .min(1),
      })
      .optional(),
    /**
     * HOW THE PEOPLE HERE WATCH THE AGENTS, and what makes that checkable.
     *
     * Additive and optional, like every field added after v2 shipped: a spec without it renders
     * exactly as it always has. What it buys is a second axis the design can follow, because
     * `operating_model` says what shape the WORK is and this says what shape the WATCHING is, and
     * only the second one answers the question a demo exists to answer.
     *
     * The evidence is a closed set of SIGNALS rather than paths into the spec, and the reason is
     * worth stating. A path can only be checked for existence. These claims are about behavior, so
     * `validateAttentionModel` RECOMPUTES each signal from this spec's own events and refuses a
     * claim that cites one which is not true. Spelling `approvals_present` correctly proves
     * nothing; having events that actually wait on a person does.
     *
     * From the EVENTS, and from nothing else, because this object is closed and strips what it does
     * not declare. There is no `agents` key here, so an agent roster never survives a parse and a
     * validator reading one would be reading a field the store has already thrown away. See
     * `kit_version` below for the same trap caught the same way.
     */
    attention_model: z
      .object({
        kind: z.enum(ATTENTION_MODELS),
        why: z.string().min(1),
        evidence: z.array(z.enum(ATTENTION_SIGNALS)).min(1),
      })
      .optional(),
    /**
     * WHAT TRADE THIS IS, which `attention_model` deliberately does not say.
     *
     * A dental practice and an airline ground crew can both be watched from a wallboard, so the
     * way of watching alone leaves the two demos identical. This is the other axis.
     *
     * `evidence` here is free text, unlike the attention model's closed signal list, and the
     * difference is honest rather than sloppy: a signal is something this engine can recompute
     * from the event stream, while the evidence for a trade is the business's own nouns and no
     * closed enum could hold them. What keeps the claim from being free is that the engine does
     * not read this field to decide anything. `validateRegister` re-derives the proof from the
     * spec's entity keys, policy refs, system refs and persona role, and the store refuses a
     * claim those do not support. The prose is for the reader; the proof is recomputed.
     */
    register: z
      .object({
        kind: z.enum(REGISTER_KINDS),
        why: z.string().min(1),
        evidence: z.array(z.string().min(1)).min(1),
      })
      .optional(),
  }),
  events: z.array(DemoEventSchema),
  /**
   * Where this demo came from: the plan version and sha it was generated against.
   *
   * Optional because a hand-written spec need not carry it, but the generator always does. A
   * trust demo that cannot say which plan produced it is asking to be taken on faith, which is
   * the posture this whole standard exists to replace. The engine renders it in the strip.
   *
   * `source` was already on `ALLOWED_SPEC_KEYS` in `contentPolicy.ts`; without it here, Zod's
   * default stripping silently dropped it at parse time, so the strip rendered "plan v undefined".
   */
  source: z
    .object({
      project: z.string().optional(),
      plan_version: z.string().optional(),
      plan_sha256: z.string().optional(),
      seed: z.string().optional(),
      generated_at: z.string().optional(),
      /*
       * The content hash of the kit that drew this demo.
       *
       * It has to be DECLARED here, not merely written by the scaffold: this object is closed,
       * Zod strips what it does not know, and `persistConnectedDemoSpec` stores the PARSED spec.
       * An undeclared key would survive in the student's file and vanish from the published one,
       * which is the worst of both, because the local copy would look correct.
       */
      kit_version: z.string().optional(),
      /*
       * TWO MORE KEYS THE CLOSED OBJECT WAS EATING, found by `strippedKeys` running against two
       * real client demos on 2026-12-05 rather than against a fixture.
       *
       * `inputs` is the list of files the build read, and `refined` says a refinement pass ran.
       * Both are written by the platform build and both were being deleted at publish, so a
       * published demo could not say what it was built from or whether it had been refined, while
       * the copy in the artifact could. Exactly the shape of the four losses before them.
       *
       * The shapes are the ones the live data actually carries, read off the two specs and not
       * guessed: `inputs` an array of repository-relative paths, `refined` a boolean.
       */
      inputs: z.array(z.string()).optional(),
      refined: z.boolean().optional(),
    })
    .optional(),
  /** Screens, entities, nav and the rest stay as v1 described them. */
  screens: z.record(z.string(), z.unknown()).optional(),
  entities: z.record(z.string(), z.unknown()).optional(),
  nav: z.array(z.unknown()).optional(),

  /*
   * THE FIVE KEYS THIS CONTRACT HAS BEEN SILENTLY DELETING, found by `strippedKeys` on its first
   * live run. This is not a new feature. It is the end of a data loss.
   *
   * The shipped scaffold writes all five, has written them since v1, and the engine reads all
   * five: `roster` draws `agents` under "Done by agents" and `people` under "Decided by people",
   * and `rules` draws `guardrails`, `systems` and `coverage`. None of them was declared here, so
   * every closed object in this schema did what a closed Zod object does and stripped them, and
   * `persistConnectedDemoSpec` stored the smaller value.
   *
   * The consequence, on every demo published through the platform build path: TWO WHOLE SCREENS
   * are blank. The roster says "The plan names no agents" on a page whose own activity log names
   * twelve, and the rules page shows no guardrails, no connections and no story coverage. Somebody
   * noticed the first symptom and, reasonably, improved the EMPTY STATE WORDING; the comment doing
   * that is still in the engine, two lines from the code that reads the key this schema was eating.
   * That is the most expensive form of this defect: a fix applied to the symptom, which makes the
   * symptom look intentional.
   *
   * It also corrects a measurement taken four days ago. The justification gate recorded the
   * `who-does-what` and `rules` screens as drawing one block and none, and called them "generated
   * stubs". They were never stubs. Their content was being deleted on the way to the database.
   *
   * Declared with REAL shapes rather than `z.unknown()`, because the point of this schema is that
   * what it admits is what it has checked, and because these now get stored and served to
   * strangers on a public link. Every field is optional so no existing spec becomes invalid: a
   * demo that never carried a roster still parses exactly as before.
   */
  agents: z.array(z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    purpose: z.string().optional(),
    trigger: z.string().optional(),
    /** Free text on purpose: the engine maps known values and prints anything else verbatim. */
    autonomy: z.string().min(1),
    stops_when: z.string().optional(),
    screen: z.string().optional(),
  })).optional(),

  people: z.array(z.object({
    role: z.string().min(1),
    decides: z.array(z.string()),
    screen: z.string().optional(),
  })).optional(),

  guardrails: z.array(z.object({
    id: z.string().min(1),
    statement: z.string().min(1),
    /** How this demo SHOWS the guardrail, when it shows it at all. */
    shown_as: z.string().optional(),
  })).optional(),

  /** Systems the real app would connect to. Simulated here, and the engine labels them so. */
  systems: z.array(z.string()).optional(),

  /** One row per story: where a reviewer can see it, or an honest note that it is not shown. */
  coverage: z.array(z.object({
    story: z.string().min(1),
    title: z.string().optional(),
    screen: z.string().nullable().optional(),
    label: z.string().optional(),
    note: z.string().optional(),
  })).optional(),
});

export type DemoSpec = z.infer<typeof DemoSpecSchema>;

export interface SpecProblem {
  path: string;
  message: string;
}

/**
 * Validate a candidate spec's SHAPE.
 *
 * Returns problems rather than throwing, because the caller (the generator) has a useful
 * half-answer: it can report every field that is wrong at once instead of one per round trip.
 * The PERSIST path turns a non-empty result into a refusal; see connectedDemoStore.
 */
export function validateDemoSpecShape(candidate: unknown): SpecProblem[] {
  const result = DemoSpecSchema.safeParse(candidate);
  if (result.success) return [];
  return result.error.issues.map((i) => ({
    path: i.path.join('.') || '(root)',
    message: i.message,
  }));
}

/** True only when the spec is shape-valid. A thin helper so callers do not re-derive emptiness. */
export function isDemoSpecShapeValid(candidate: unknown): candidate is DemoSpec {
  return validateDemoSpecShape(candidate).length === 0;
}

/* ------------------------------------------------------- the keys the pictures are drawn from */

const TONES = ['ok', 'attention', 'strong'];
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);

/**
 * A DECLARED SHAPE WITH NO SCREEN TO SHOW IT, reported and never refused.
 *
 * ## What this catches, and the much larger thing it deliberately does not
 *
 * A spec can declare `coverage` and carry no `schedule` screen. Sometimes that is a deleted
 * screen or an emitter bug, and a reviewer should hear about it. Far more often it is the
 * scaffold's own documented fallback: `leadScreen` in `demoScaffold/shapeToScreens.ts` returns
 * null plus a note whenever the data cannot carry the archetype, and those data requirements are
 * STRICTLY STRONGER than the evidence rules a claim is validated against. Coverage needs two date
 * fields while the evidence rule needs one time field; monitor needs a `meter` while the rule
 * accepts a `number`; pipeline needs an enum with two or more values while the rule accepts any
 * enum. So a perfectly valid spec routinely and correctly ships without its archetype screen.
 *
 * Reporting both alike would mean a finding on demos that are working exactly as designed, and a
 * reviewer who learns that findings are noise stops reading the ones that are not. So this asks
 * `archetypeSupported`, the SAME predicate the scaffold builds from, and reports only when the
 * data WOULD have carried the screen and the screen is not there.
 *
 * ## Why it refuses nothing
 *
 * Following `visualFieldProblems` directly above, and for the reason `platformBuild/
 * uploadContract.ts` already gives about its findings: withholding a whole demo over a screen
 * would be the worse trade. The unprovable CLAIM is a refusal, in `connectedDemoStore`, because
 * that is a false statement about the business. A missing screen is an incomplete picture.
 */
export function operatingModelFindings(candidate: unknown): SpecProblem[] {
  const problems: SpecProblem[] = [];
  if (!isRec(candidate) || !isRec(candidate.app)) return problems;
  const claim = candidate.app.operating_model;
  if (!isRec(claim) || typeof claim.kind !== 'string') return problems;

  const kind = claim.kind as ShapeKind;
  if (!OPERATING_MODELS.includes(kind)) {
    problems.push({
      path: 'app.operating_model.kind',
      message: `"${claim.kind}" is not an operating model, so no shape can be built from it`,
    });
    return problems;
  }

  const entities = isRec(candidate.entities) ? candidate.entities : {};
  const screens = isRec(candidate.screens) ? candidate.screens : {};
  const wanted = LEADS[kind].screen;
  const present = Object.values(screens)
    .some((sc) => isRec(sc) && sc.type === wanted);
  if (present) return problems;

  /*
   * WHICH RECORD THE CLAIM IS ABOUT, taken from the claim's own evidence rather than guessed.
   * The entity cited most often is the one the business runs on; ties go to the first citation,
   * so the answer is stable.
   */
  const cited: string[] = Array.isArray(claim.evidence)
    ? claim.evidence.filter(isRec).map((e) => String(e.entity)).filter((e) => e in entities)
    : [];
  if (!cited.length) return problems;
  const tally = new Map<string, number>();
  for (const e of cited) tally.set(e, (tally.get(e) || 0) + 1);
  const primary = cited.reduce((best, e) => ((tally.get(e) || 0) > (tally.get(best) || 0) ? e : best), cited[0]);

  if (!archetypeSupported(kind, primary, entities as Record<string, ShapeEntity>)) return problems;

  problems.push({
    path: 'app.operating_model',
    message: `this spec says the business runs as ${kind} and "${primary}" carries what a ${wanted} `
      + `screen needs, but no screen of type ${wanted} is here, so the demo cannot show the shape it claims`,
  });
  return problems;
}

/**
 * The optional field keys the visual engine reads, checked WHERE THEY ARE PRESENT.
 *
 * ## Why these are not in `DemoSpecSchema`
 *
 * `screens`, `entities` and `nav` are typed as opaque records on purpose, and tightening them
 * would be unsafe in two ways at once. Zod STRIPS unknown keys, so giving entities a structure
 * would silently delete every key the structure forgot, from a value that is about to be stored
 * and served. And `demoRender.ts` validates at REQUEST time, so a stricter schema would stop an
 * already-published demo from rendering: a link a client holds would go dark because of a field
 * that only affects a chart. Taking a working demo away is worse than drawing one fewer picture.
 *
 * ## What this is for
 *
 * A wrong type in one of these keys loses a PICTURE, silently. `max: "30"` is not a ceiling, so
 * the meter is never planned and the number appears bare, with no error anywhere: the rules read
 * the field, find no usable number, and correctly keep the table. That is the failure this
 * reports, at the door where the spec is written rather than in a viewer's browser.
 *
 * It returns findings and refuses nothing. The caller decides, and the callers that exist record
 * them against the build without withholding the demo.
 */
export function visualFieldProblems(candidate: unknown): SpecProblem[] {
  const problems: SpecProblem[] = [];
  if (!isRec(candidate) || !isRec(candidate.entities)) return problems;

  for (const [key, raw] of Object.entries(candidate.entities)) {
    if (!isRec(raw) || !Array.isArray(raw.fields)) continue;

    /** Every field key this entity declares. Both `window` and `max_from` name one. */
    const keys = raw.fields.filter(isRec).map((f) => f.key);
    /** The keys that hold a number a ceiling can be read from. Mirrors `siblingLimit`. */
    const numericKeys = raw.fields
      .filter(isRec)
      .filter((f) => f.type === 'number' || f.type === 'money' || f.type === 'meter')
      .map((f) => f.key);

    /*
     * The declared waiting period, checked where it is PRESENT.
     *
     * Same failure as a mistyped `max`: the rules read it, find nothing usable, and correctly
     * draw no window, with no error anywhere. Reported here, at the door, rather than left to
     * be noticed as a picture that never appeared.
     */
    if (raw.window !== undefined) {
      const at = `entities.${key}.window`;
      const w = raw.window;
      if (!isRec(w)) {
        problems.push({ path: at, message: 'window must be an object naming two time fields' });
      } else {
        for (const end of ['from', 'to'] as const) {
          if (typeof w[end] !== 'string' || !w[end]) {
            problems.push({ path: at, message: `window.${end} must name a field on this entity` });
          } else if (!keys.includes(w[end])) {
            problems.push({
              path: at,
              message: `window.${end} is "${String(w[end])}", which this entity does not declare, so no window can be drawn`,
            });
          }
        }
        if (w.from && w.from === w.to) {
          problems.push({ path: at, message: 'window.from and window.to are the same field, so the window has no length' });
        }
      }
    }
    raw.fields.forEach((f, i) => {
      if (!isRec(f)) return;
      const at = `entities.${key}.fields[${i}]${typeof f.key === 'string' ? ` (${f.key})` : ''}`;
      const say = (message: string): void => { problems.push({ path: at, message }); };

      for (const n of ['max', 'target', 'warn'] as const) {
        if (f[n] !== undefined && !isNum(f[n])) {
          say(`${n} must be a number; "${String(f[n])}" is read as no ceiling at all, so the meter is never drawn`);
        }
      }
      if (f.unit !== undefined && typeof f.unit !== 'string') {
        say('unit must be a string');
      }

      /*
       * A PER-ROW CEILING, which names a sibling column instead of stating a number.
       *
       * Checked exactly like `window.from`: it has to be a string, and it has to name a field
       * this entity actually declares, because `rowsPastLimit` resolves a dangling reference
       * to no ceiling at all and draws nothing. Same silent lost picture, same door.
       *
       * It must also name a NUMERIC field. A ceiling read from a column of words is not a
       * cautious ceiling, it is no ceiling, and the engine deliberately refuses to guess that
       * a text column holding digits was meant as a limit.
       */
      for (const n of ['max_from', 'warn_from'] as const) {
        if (f[n] === undefined) continue;
        if (typeof f[n] !== 'string' || !f[n]) {
          say(`${n} must name a numeric field on this entity`);
        } else if (!keys.includes(f[n])) {
          say(`${n} is "${String(f[n])}", which this entity does not declare, so no ceiling can be read and no meter is drawn`);
        } else if (!numericKeys.includes(f[n])) {
          say(`${n} names "${String(f[n])}", which is not a number, money or meter field, so there is no ceiling to read from it`);
        } else if (f[n] === f.key) {
          say(`${n} names this field itself, so every row would be measured against its own value`);
        }
      }
      // A ceiling is what `warn` is a fraction of. On its own it measures nothing.
      if (f.warn !== undefined && f.max === undefined && f.target === undefined && f.max_from === undefined) {
        say('warn has no max or target to warn against');
      }
      /*
       * An absolute `warn` against a PER-ROW ceiling is dead, and silence would let the author
       * believe they had an amber band. One amber number cannot serve rows whose ceilings are
       * seven and seven hundred, so `rowsPastLimit` ignores it and amber comes from
       * `warn_from`. Said out loud here rather than discovered as a band that never appeared.
       */
      if (f.warn !== undefined && f.max_from !== undefined) {
        say('warn is ignored when max_from sets a ceiling per row, because one amber number cannot serve rows with different ceilings; use warn_from');
      }
      // Amber with nothing to be amber against measures nothing, same as a lone `warn`.
      if (f.warn_from !== undefined && f.max_from === undefined) {
        say('warn_from has no max_from to warn against');
      }
      // A meter IS a bar against a limit. Without one there is nothing to draw.
      if (f.type === 'meter' && !isNum(f.max) && !isNum(f.target) && f.max_from === undefined) {
        say('a meter needs a numeric max or target, or a max_from naming the column that holds each row\'s own');
      }
      for (const m of ['tones', 'labels'] as const) {
        if (f[m] !== undefined && !isRec(f[m])) say(`${m} must be an object of value to ${m === 'tones' ? 'tone' : 'words'}`);
      }
      if (isRec(f.tones)) {
        for (const [value, tone] of Object.entries(f.tones)) {
          if (typeof tone !== 'string' || !TONES.includes(tone)) {
            say(`tone for "${value}" must be one of ${TONES.join(', ')}; "${String(tone)}" renders as no tone`);
          }
        }
      }
    });
  }
  return problems;
}
