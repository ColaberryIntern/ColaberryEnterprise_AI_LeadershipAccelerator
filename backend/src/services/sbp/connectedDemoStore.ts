import crypto from 'crypto';
import { sequelize } from '../../config/database';
import { QueryTypes } from 'sequelize';
import type { BuildPlan } from './planContract';
import { buildConnectedDemoSpec, ConnectedDemoDataModelMissing } from './connectedDemoSpec';
import { DemoSpecSchema, validateDemoSpecShape, type DemoSpec } from './demoSpec/contract';
import { validateOperatingModel, type SpecEntitiesView } from './demoShape/operatingModel';
import { validateAttentionModel, type SpecAttentionView } from './demoShape/attentionModel';
import { validateDesign } from './demoShape/designTokens';
import { validateRegister } from './demoShape/designRegisters';
import { rationaleDefects } from './demoShape/designRationale';
import { strippingProblems } from './demoSpec/strippedKeys';
import { visualPlan } from './demoVisual/visualPlan';
import {
  checkDemoSpecContent,
  RESTRICTED_PROJECT_FIELDS,
  type ContentProblem,
} from './demoSpec/contentPolicy';

/**
 * connectedDemoStore - generate a demo spec and persist it to `projects.demo_spec`. I/O.
 *
 * The rule about what a spec may contain lives in `demoSpec/`, and the rule about what a spec
 * says lives in `connectedDemoSpec.ts`, both pure. This module only moves rows, which is the same
 * split `projectMeasurementStore` and `caseStudyFoundation` already use.
 *
 * ## It does not publish
 *
 * `demo_share_enabled` is never written here. Generating a demo and publishing one are different
 * decisions, and collapsing them is what "off by default" would stop meaning. A regeneration must
 * not silently republish a demo somebody turned off, and the first generation must not put a
 * public link into the world that nobody asked for. The publish control is a separate
 * authenticated act.
 *
 * ## Writes fail LOUD
 *
 * The reads in this repo's other stores fail soft because a missing optional section should not
 * take down a page. This is a write. Losing a demo somebody generated, silently, leaves them
 * looking at a Command Center that says the demo exists and a link that does not work.
 */

export type ConnectedDemoRefusal =
  | 'ConnectedDemoDataModelMissing'
  | 'ConnectedDemoSpecInvalid'
  | 'ConnectedDemoContentRefused'
  | 'ConnectedDemoClaimUnproven'
  /*
   * A design that names a token this engine does not define, or states a value outside that
   * token's grammar. Its own class rather than `SpecInvalid`, because the two want different
   * reactions: a shape error means the generator emitted the wrong structure, and this means a
   * value would have been written into a stylesheet unchecked.
   */
  | 'ConnectedDemoDesignRefused'
  | 'ConnectedDemoRegisterRefused'
  /*
   * A design this engine cannot explain. Its own class because the reaction differs again: the
   * two above mean a value or a claim was wrong, and this means every value was fine and the
   * engine still could not say WHY it chose them. That is a defect in us, not in the business,
   * and the message says so rather than blaming the spec it was handed.
   */
  | 'ConnectedDemoRationaleShort'
  /*
   * A field the producer wrote and the contract ate. Its own class because the fix is in a
   * different file from every other refusal here: the others mean the spec is wrong, and this
   * means the CONTRACT has not been told about a field somebody is already producing.
   */
  | 'ConnectedDemoSpecStripped'
  | 'ConnectedDemoProjectMissing';

export class ConnectedDemoStoreError extends Error {
  readonly name = 'ConnectedDemoStoreError';

  constructor(
    readonly error_class: ConnectedDemoRefusal,
    message: string,
    readonly problems: Array<{ path: string; message: string }> = [],
  ) {
    super(message);
  }
}

export interface GenerateConnectedDemoInput {
  projectId: string;
  plan: BuildPlan;
  dataModel: unknown;
  planSha: string;
  planVersion: string;
  generatedAt: string;
}

export interface GenerateConnectedDemoResult {
  projectId: string;
  /** The unguessable public address. Minted once and then stable across regenerations. */
  shareToken: string;
  /** Always the row's CURRENT value, never set by this module. */
  shareEnabled: boolean;
  spec: DemoSpec;
  eventCount: number;
}

/**
 * 32 bytes of CSPRNG as base64url.
 *
 * `crypto.randomUUID()` would be 122 bits with a published structure; this is 256 bits with none.
 * The token is the ONLY thing standing between an unauthenticated request and a project's demo,
 * so it is sized as a secret rather than as an identifier.
 */
function mintShareToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Every string inside a value, at any depth.
 *
 * A JSONB column is not one needle, it is many. Handing the policy a stringified
 * `{"vendor":"Acme Health"}` gives it a needle longer than anything a spec holds, so `includes`
 * can never match and the check silently protects nothing. What must not leak is "Acme Health".
 *
 * `includeKeys` is true for free-form columns (`data_sources`, `portfolio_cache`) where an
 * organization name can legitimately BE a key, and false for structured-config columns whose keys
 * are platform-set schema, not secrets - see `STRUCTURAL_CONFIG_FIELDS`.
 */
function stringsWithin(value: unknown, depth = 0, includeKeys = true): string[] {
  // The cap exists so a cycle or a pathological blob cannot hang the write path, but a verifier
  // showed 8 was low enough to be a real hole: a restricted value nested 10 deep in
  // `project_variables` sailed through. 32 is far past anything a hand-authored JSONB column
  // holds while still bounding the walk.
  if (depth > 32) return [];
  if (typeof value === 'string') return [value];
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)];
  if (Array.isArray(value)) return value.flatMap((v) => stringsWithin(v, depth + 1, includeKeys));
  if (value && typeof value === 'object') {
    // Keys as well as values: a column whose KEY names the organization leaks just as readily -
    // UNLESS the column's keys are structural config (includeKeys=false), where the key is schema.
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => [
      ...(includeKeys ? [k] : []),
      ...stringsWithin(v, depth + 1, includeKeys),
    ]);
  }
  return [];
}

/**
 * Columns whose JSON KEYS are platform-set structural config, not customer secrets. For these the
 * policy needles the VALUES only.
 *
 * `project_variables` holds routing config - `{ kind: "gov", gov_canonical_id, gov_delivery_project_id,
 * command_center_url }`. Treating the key `kind` as a restricted needle matched every connected-demo
 * spec's own `kind` field and refused every gov demo (2026-11-30) - a false positive that protected
 * nothing. The VALUES are still checked, so a real secret stored in one of these columns is still
 * caught; only the structural keys stop being needles.
 */
const STRUCTURAL_CONFIG_FIELDS = new Set<string>(['project_variables', 'readiness_score_breakdown']);

/** The restricted values for one project, read as a map of column -> value(s). */
async function restrictedValuesFor(projectId: string): Promise<Record<string, string[]>> {
  const columns = RESTRICTED_PROJECT_FIELDS.join(', ');
  const rows = await sequelize.query<Record<string, unknown>>(
    `SELECT ${columns} FROM projects WHERE id = :projectId`,
    { replacements: { projectId }, type: QueryTypes.SELECT },
  );
  const row = rows[0];
  if (!row) {
    throw new ConnectedDemoStoreError(
      'ConnectedDemoProjectMissing',
      `no project ${projectId}`,
    );
  }
  const out: Record<string, string[]> = {};
  for (const field of RESTRICTED_PROJECT_FIELDS) {
    out[field] = stringsWithin(row[field], 0, !STRUCTURAL_CONFIG_FIELDS.has(field));
  }
  return out;
}

/**
 * Generate and persist. Idempotent: running twice updates one row and mints no second token.
 *
 * Refuses, writing NOTHING, when:
 *   - the data model is absent (`ConnectedDemoDataModelMissing`) - STORY-900 hard-depends on
 *     STORY-000, so a demo without a data model would invent tables the student does not have
 *   - the generated spec fails its contract (`ConnectedDemoSpecInvalid`)
 *   - the spec carries a restricted project value (`ConnectedDemoContentRefused`)
 *
 * The content check runs HERE, at the write boundary, and not at the response boundary, because
 * `demo_spec` has to be on the public route's allow-list for the feature to work at all. It is
 * therefore the one field a response-side sentinel is structurally blind to. See
 * `demoSpec/contentPolicy.ts`.
 */
export async function generateConnectedDemo(
  input: GenerateConnectedDemoInput,
): Promise<GenerateConnectedDemoResult> {
  // Read first: a project that does not exist should fail before any generation work.
  const restricted = await restrictedValuesFor(input.projectId);

  let spec: DemoSpec;
  try {
    spec = buildConnectedDemoSpec({
      plan: input.plan,
      dataModel: input.dataModel,
      planSha: input.planSha,
      planVersion: input.planVersion,
      generatedAt: input.generatedAt,
    });
  } catch (err: unknown) {
    if (err instanceof ConnectedDemoDataModelMissing) {
      throw new ConnectedDemoStoreError('ConnectedDemoDataModelMissing', err.message);
    }
    throw err;
  }

  // The spec is built; everything from here is the same for any source of one. Passing the
  // restricted values we already read avoids a second query for the same row.
  return persistConnectedDemoSpec(input.projectId, spec, restricted);
}

/**
 * Validate one spec and persist it. The ONLY path by which `projects.demo_spec` is written.
 *
 * ## Why this is its own exported function
 *
 * There are now two sources of a demo spec. `generateConnectedDemo` above builds one from a
 * student's plan and data model. `adoptPlatformConnectedDemo` takes the one a platform build
 * already produced and stored. Both must clear the same two gates and land through the same
 * statement, or "an invalid spec is never persisted" and "a token is never rotated" become
 * properties of one call site rather than of this module. The comment that used to sit on the
 * shape check said exactly this ("true of the MODULE rather than of one call site") while the
 * code made it true of one function; this makes the code match.
 *
 * `restrictedValues` is an optimization only. Omitted, it is read here, and that read doubles as
 * the proof the project exists.
 */
export async function persistConnectedDemoSpec(
  projectId: string,
  /*
   * `unknown`, not `DemoSpec`, and that is the point rather than laziness. An adopted spec comes
   * out of a JSONB column as a parsed value with no type behind it. Taking `unknown` and narrowing
   * HERE means the one validation in this module is also the one place the type is established,
   * so no caller can obtain a `DemoSpec` without having passed the gate.
   */
  spec: unknown,
  restrictedValues?: Record<string, string[]>,
): Promise<GenerateConnectedDemoResult> {
  const restricted = restrictedValues ?? (await restrictedValuesFor(projectId));

  // Belt and braces for a generated spec, load bearing for an adopted one: a spec stored by a
  // platform build passed the contract AS IT STOOD AT UPLOAD, which may predate a contract
  // change by weeks. Checked again here, where it is about to be served to strangers.
  const shapeProblems = validateDemoSpecShape(spec);
  if (shapeProblems.length) {
    throw new ConnectedDemoStoreError(
      'ConnectedDemoSpecInvalid',
      `spec failed its own contract: ${shapeProblems.map((p) => p.path).join(', ')}`,
      shapeProblems,
    );
  }

  // Parse, not cast: the check above proves the shape, and this is what turns that proof into a
  // type. Everything below reads `parsed`, so an unvalidated value cannot reach the statement.
  const parsed = DemoSpecSchema.parse(spec);

  /*
   * AND WHAT THE PARSE JUST THREW AWAY.
   *
   * Every object in `DemoSpecSchema` is closed, and a closed Zod object strips what it does not
   * declare instead of complaining. The line above therefore has a silent failure mode: a producer
   * that writes a field the contract has not been told about gets no error, no warning, and no
   * field, and this function then stores the smaller value.
   *
   * That has happened four times in this subsystem: `app.accent`, `source`, `kit_version` and the
   * agent roster. Each was in plain sight in the stored JSON for weeks, which is the argument for
   * a refusal rather than a log line. The field was already observable; nobody was observing. A
   * warning goes to the same place nobody was looking. This goes to whoever is running the build
   * while they are running it, which is the only moment the fix is cheap.
   *
   * It names the path, because "a key was stripped" sends somebody reading a 300 line schema and
   * "app.accent was stripped" sends them to one line of it.
   */
  const stripped = strippingProblems(spec, parsed);
  if (stripped.length) {
    throw new ConnectedDemoStoreError(
      'ConnectedDemoSpecStripped',
      'the contract silently dropped fields this producer wrote, so storing the parsed spec '
        + `would lose them: ${stripped.slice(0, 8).map((k) => `${k.path} (${k.kind})`).join(', ')}`
        + (stripped.length > 8 ? ` and ${stripped.length - 8} more` : '')
        + '. Declare them in DemoSpecSchema or stop writing them.',
      stripped.map((k) => ({ path: k.path, message: `written as ${k.kind}, absent after parse` })),
    );
  }

  const contentProblems: ContentProblem[] = checkDemoSpecContent(parsed, restricted);
  if (contentProblems.length) {
    throw new ConnectedDemoStoreError(
      'ConnectedDemoContentRefused',
      `spec carries restricted project data: ${contentProblems.map((p) => p.path).join(', ')}`,
      contentProblems,
    );
  }

  /*
   * A CLAIM THE SPEC CANNOT PAY FOR IS REFUSED HERE, WHERE IT BECOMES PUBLIC.
   *
   * `app.operating_model` says HOW THE BUSINESS RUNS and cites the fields that make it true, and
   * the shape of the whole app is built from it. Until this call existed, nothing checked the
   * citations after the spec left the tool that wrote them: `demoSpec/contract.ts` said this
   * check "runs at the same boundary as the content policy" and it did not run anywhere, which
   * is a comment describing an intention as a fact.
   *
   * It matters because the spec is EDITED after the deterministic part finishes. STORY-900's
   * Step 3 tells the agent to refine it by hand, and the adopt path above re-stores a spec that
   * "passed the contract AS IT STOOD AT UPLOAD", possibly weeks ago. Either route can rename a
   * field and leave the claim pointing at nothing, and the demo would then assert a shape its
   * own data cannot support, to a stranger, on a public link.
   *
   * Both callers reach this function, which is why the guard is here rather than in either one.
   *
   * ABSENCE IS NOT A FAILURE. A spec with no claim is written exactly as before; this refuses a
   * false claim, never a missing one.
   */
  const claim = parsed.app.operating_model;
  if (claim) {
    const claimProblems = validateOperatingModel(claim, (parsed.entities || {}) as SpecEntitiesView);
    if (claimProblems.length) {
      throw new ConnectedDemoStoreError(
        'ConnectedDemoClaimUnproven',
        `spec claims a shape its own data does not support: ${claimProblems.map((p) => p.message).join('; ')}`,
        claimProblems,
      );
    }
  }

  /*
   * AND THE SAME FOR THE CLAIM ABOUT HOW ITS PEOPLE WATCH IT.
   *
   * `attention_model` will decide the design the way `operating_model` decides the screens, so it
   * is held to the same bar at the same boundary: a claim the spec cannot pay for never becomes
   * public.
   *
   * It is checked harder than its sibling, deliberately. The operating-model evidence is a set of
   * PATHS, and the question there is whether they resolve. These are SIGNALS about behavior, and
   * the question is whether they are true, so the validator recomputes each one from this spec's
   * own events rather than trusting the claim. A spec cannot say its people approve work before it
   * happens unless events in it actually wait on somebody.
   */
  const attention = parsed.app.attention_model;
  if (attention) {
    /*
     * The PARSED spec's events, and nothing else.
     *
     * An earlier draft also passed `parsed.agents`. There is no such thing: `DemoSpecSchema` is a
     * closed object with no `agents` key, so the parse strips it and the compiler says so. Had the
     * cast silenced it, `agents_stop` would have been permanently false here and every `gate` and
     * `sentinel` claim would have been refused with a message blaming the business.
     */
    const attentionProblems = validateAttentionModel(attention, {
      events: parsed.events as SpecAttentionView['events'],
    });
    if (attentionProblems.length) {
      throw new ConnectedDemoStoreError(
        'ConnectedDemoClaimUnproven',
        `spec claims a way of watching that its own events do not show: ${attentionProblems.map((p) => p.message).join('; ')}`,
        attentionProblems,
      );
    }
  }


  /*
   * AND THE DESIGN ITSELF, which is the layer the claim above finally reaches.
   *
   * Checked here rather than in Zod for the same reason the two claim validators are: the schema
   * can say "a map of string to string" and cannot say "a name the engine defines, holding a value
   * that is safe to write into a stylesheet". That second sentence is the whole point. A custom
   * property is substituted wherever `var()` appears, so an unchecked value is not a bad color,
   * it is an injection point.
   *
   * Refused with the offending token named. Never dropped: dropping a design field quietly is
   * exactly what happened to `accent` for months, and it is why a published demo had no color of
   * its own while three different places were busy setting one.
   */
  const designProblems = validateDesign(parsed.app.design);
  if (designProblems.length) {
    throw new ConnectedDemoStoreError(
      'ConnectedDemoDesignRefused',
      `spec asks for a design this engine cannot safely draw: ${designProblems.map((p) => p.message).join('; ')}`,
      designProblems,
    );
  }

  /*
   * A trade this spec cannot show is a trade it does not get.
   *
   * The same bar the attention claim is held to, applied to the other axis. The claim is prose,
   * so the engine does not read it to decide anything: `validateRegister` re-derives the proof
   * from the spec's own entity keys, policy refs, system refs and persona role, and refuses the
   * claim those do not support. A demo that calls itself clinical because somebody typed the word
   * in a sentence is the thing this whole ladder exists to end.
   */
  const registerProblems = validateRegister(parsed);
  if (registerProblems.length) {
    throw new ConnectedDemoStoreError(
      'ConnectedDemoRegisterRefused',
      `spec claims a trade its own content does not show: ${registerProblems.map((p) => p.message).join('; ')}`,
      registerProblems,
    );
  }

  /*
   * AND FINALLY: can the engine say why?
   *
   * The last rung. Everything above checks that the design is SAFE and that the claims it makes
   * are PROVEN. This checks that the design is EXPLAINED, which is the thing Ali actually asked
   * for on 4 Dec after seeing demos that looked the same every time. `rationaleDefects` builds
   * the full set of reasons and returns everything wrong with it: a reason that rejects nothing,
   * a citation nobody can follow, a sentence repeated to pad a page, a claim about something the
   * page does not draw, an empty phrase, or a column the page draws and never explains. An empty
   * array is the only passing answer.
   *
   * ## What it does NOT check, and why that is the interesting part
   *
   * Not the volume floors. `rationaleDefects` leaves out "25 reasons overall" and "3 per
   * component" on purpose, and the reason is a measurement taken while wiring this gate: a spec
   * the real generator produced from a ONE-TABLE data model scores TEN. Not because the engine
   * went quiet, but because a one-table business has one screen and a handful of columns, so
   * there are ten decisions to explain and the engine explained all ten.
   *
   * Gating that write on 25 would refuse to generate a demo for a simple business BECAUSE it is
   * simple. That is the same mistake the per-page count was already dropped for, one level deeper
   * in, and finding it here rather than in production is the only reason this gate is worth
   * having. The counts live in `designRationale.test.ts`, against fixed fixtures, where they
   * measure the engine's capacity to argue rather than the client's capacity to be complicated.
   *
   * What survives on the write path is every rule that asks for a constant SHARE of the work
   * instead of a constant amount: one column, one explanation; one refusal, one reason; no page
   * unaccounted for; and no reason that is theater.
   *
   * ## Why HERE and not at render
   *
   * This is the write path for a NEW spec, which is the one moment where a shortfall is both
   * detectable and fixable. A published demo is only ever read from this table, so nothing below
   * can reach back and break a link somebody has already shared: breaking a client's live demo to
   * enforce our own promise about explanation would be charging them for our standards. The
   * render path deliberately has no gate at all.
   *
   * ## Why a refusal and not a finding
   *
   * `uploadContract` records the quality findings it can, and that is right there, because the
   * runner that uploaded a weak field cannot be stopped mid-build without throwing away work
   * somebody paid for. Here the generator is OURS. A spec this engine cannot explain is a spec we
   * built, in this process, from a plan we also built, and storing it would mean publishing a
   * demo whose design has no stated reason while a module one directory over claims every design
   * has 25 of them. The honest options were refuse or delete the promise.
   *
   * ## The kill switch
   *
   * `RATIONALE_ENFORCED` turns this off, and it is read inside `designRationale` rather than
   * tested here. That is the same choice T2 made about the look: a caller that re-implements the
   * policy drifts from it in exactly the direction that hides the bug, because whoever edits the
   * policy is not whoever maintains the caller. So this call site has no opinion about whether
   * the gate is on; it refuses what comes back and nothing else.
   *
   * Flipping the switch costs exactly this: specs persist unexplained and the shortfalls go
   * unrecorded, while `designRationale.test.ts` still fails in CI, so the engine's own
   * justification stays measured even with the gate off. That last part is deliberate. A kill
   * switch that also blinds the tests is not a kill switch, it is a way to lose the feature
   * quietly.
   */
  const shortfalls = rationaleDefects(parsed as never, visualPlan(parsed) as never);
  if (shortfalls.length) {
    throw new ConnectedDemoStoreError(
      'ConnectedDemoRationaleShort',
      'this engine cannot explain the design it chose for this demo: '
        + shortfalls.slice(0, 6).map((p) => `${p.scope}: ${p.rule} (${p.detail})`).join('; ')
        + (shortfalls.length > 6 ? ` and ${shortfalls.length - 6} more` : ''),
      shortfalls.map((p) => ({ path: `${p.scope}/${p.rule}`, message: p.detail })),
    );
  }

  /*
   * One statement, and note what it does NOT touch.
   *
   * `demo_share_token` uses COALESCE so an existing token survives: the link somebody has already
   * shared keeps working across a regeneration. `demo_share_enabled` is absent from the SET list
   * entirely, which is stronger than setting it to its current value - there is no expression
   * here that could be edited into flipping it.
   */
  const rows = await sequelize.query<{ demo_share_token: string; demo_share_enabled: boolean }>(
    `UPDATE projects
        SET demo_spec = CAST(:spec AS JSONB),
            demo_share_token = COALESCE(demo_share_token, :newToken)
      WHERE id = :projectId
      RETURNING demo_share_token, demo_share_enabled`,
    {
      replacements: {
        spec: JSON.stringify(parsed),
        newToken: mintShareToken(),
        projectId,
      },
      type: QueryTypes.SELECT,
    },
  );

  const row = rows[0];
  if (!row) {
    throw new ConnectedDemoStoreError(
      'ConnectedDemoProjectMissing',
      `project ${projectId} disappeared between the read and the write`,
    );
  }

  return {
    projectId,
    shareToken: row.demo_share_token,
    shareEnabled: row.demo_share_enabled,
    spec: parsed,
    eventCount: parsed.events.length,
  };
}
