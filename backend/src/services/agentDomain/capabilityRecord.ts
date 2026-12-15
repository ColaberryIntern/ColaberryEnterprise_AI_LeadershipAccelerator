/**
 * The capability matrix contract, and the loader for the ten domain files.
 *
 * Run `20261007-school-agent-factory` (T05), session CC-20261006-a4k7.
 *
 * WHY THE DATA IS JSON AND NOT TYPESCRIPT. 443 capability records across ten domains, each
 * carrying its own evidence citations, workflow, exceptions, tool list and per-release behaviour.
 * Hand-maintaining that as TS literals would guarantee drift; the files are the research output and
 * are reviewable as such. This module is the typed seam over them, and its tests are what stop a
 * malformed record reaching anything downstream.
 *
 * THE RECORDS ARE PLANNING DATA. Nothing here grants a capability, enables an agent, or authorizes
 * an action. Every record is `requirement_validation_state: 'draft'` because no manager has
 * validated one, and the loader refuses a record that claims otherwise -- see
 * `assertDraftOnlyInvariant`. The expected count of `confirmed` capabilities at the end of this
 * phase is ZERO, and that is reported rather than dressed up as coverage.
 *
 * SOURCED FROM FOUR INPUTS, per the owner's amendment: verified legacy-agent functionality,
 * existing application functionality, the manager's own responsibilities, and proposed new
 * responsibilities including DA work transitioning to AI. Legacy inheritance is ONE input, not the
 * definition -- `product_experience` has zero legacy rows and 25 capabilities.
 */

import * as fs from 'fs';
import * as path from 'path';
import { AGENT_DOMAIN_KEYS, type AgentDomainKey } from './agentDomainRegistry';

/** Which of the four sources a capability came from. */
export type CapabilityClassification =
  | 'inherited'
  | 'existing_application'
  | 'manager_defined'
  | 'proposed_new';

/** What exists in the application today. Independent of whether anyone validated the requirement. */
export type ImplementationState = 'absent' | 'partial' | 'implemented' | 'unknown';

/** Whether a human has confirmed the requirement. Independent of what is built. */
export type RequirementValidationState = 'draft' | 'confirmed' | 'rejected';

/** How a legacy agent row was resolved. Every row gets exactly one. */
export type LegacyDisposition =
  | 'migrated_to_capability'
  | 'retired'
  | 'superseded'
  | 'unknown';

export interface ReleaseBehaviour {
  readonly autonomy: string;
  readonly behaviour: string;
  readonly acceptance_criteria: string;
}

/**
 * The one concrete task an agent is judged on at `L4-AGENT-WATCHED`, when its criteria have been
 * agreed by the builder and their manager.
 *
 * `release_behaviour` describes what the capability does at each rung. The first task is often
 * narrower than that, and judging it by the rung's criteria asks for things nobody agreed to.
 */
export interface AgentWatchedTask {
  readonly name: string;
  readonly behaviour: string;
  /** Written to the board as agreed, in order. These REPLACE the generic step 4 criteria. */
  readonly acceptance_criteria: ReadonlyArray<string>;
  /** Who agreed these criteria, and where that is recorded. */
  readonly source: string;
}

export interface CapabilityRecord {
  readonly capability_id: string;
  readonly name: string;
  readonly business_outcome: string;
  readonly intended_users: ReadonlyArray<string>;
  readonly classification: CapabilityClassification;
  readonly source: string;
  readonly supporting_evidence: ReadonlyArray<string>;
  readonly implementation_state: ImplementationState;
  readonly requirement_validation_state: RequirementValidationState;
  readonly validation_dependency: string;
  readonly inputs: ReadonlyArray<string>;
  readonly outputs: ReadonlyArray<string>;
  readonly workflow: ReadonlyArray<string>;
  readonly exceptions: ReadonlyArray<string>;
  readonly dependencies: ReadonlyArray<string>;
  readonly application_pages: ReadonlyArray<string>;
  readonly apis: ReadonlyArray<string>;
  readonly source_modules: ReadonlyArray<string>;
  readonly required_tools: ReadonlyArray<string>;
  readonly permissions_by_environment?: Record<string, { human: string[]; agent: string[] }>;
  readonly human_decision: boolean;
  readonly starting_autonomy: string;
  readonly max_permitted_autonomy: string;
  readonly max_autonomy_rationale?: string;
  readonly blocked_by: ReadonlyArray<string>;
  readonly release_behaviour: ReadonlyArray<ReleaseBehaviour>;
  readonly agent_watched_task?: AgentWatchedTask;
  /** Domain-specific extras: pii_exposure, financial_consequence, public_facing, reaches_learners… */
  readonly [extra: string]: unknown;
}

export interface LegacyDispositionRecord {
  readonly agent_name: string;
  readonly proposed_kind: string;
  readonly disposition: LegacyDisposition;
  readonly capability_id: string | null;
  readonly reason: string;
  readonly becomes_tool_on?: string | null;
}

export interface DomainCapabilityMatrix {
  readonly domain_key: AgentDomainKey;
  readonly accountable_human: string;
  readonly manager_identity_id: string;
  readonly researched_at: string;
  readonly agent_id?: string | null;
  readonly agent_name?: string | null;
  readonly capabilities: ReadonlyArray<CapabilityRecord>;
  /**
   * The capabilities this domain is building now, when it is not just the first one.
   *
   * Add to this list, do not swap: dropping a capability removes its ladder from the plan, and the
   * board reconciler refuses the whole domain if any of those stories carry work.
   */
  readonly in_flight?: ReadonlyArray<string>;
  readonly legacy_dispositions: ReadonlyArray<LegacyDispositionRecord>;
  readonly notes?: ReadonlyArray<string>;
  readonly [extra: string]: unknown;
}

/**
 * The capabilities the execution policy denies by default, RE-EXPORTED from the policy itself.
 *
 * This was a hardcoded copy of the eight values. The two lists were byte-identical, so nothing was
 * wrong today -- but the test asserting `length === 8` was validating the local literal, which
 * means a ninth denial added to the real policy would never have been observed here. A second copy
 * of a security list is a second thing to keep true.
 */
export { DENIED_CAPABILITIES } from '../delivery/execution/executionPolicy';

const DIR = path.join(__dirname, 'capabilities');

let cache: Map<string, DomainCapabilityMatrix> | null = null;

/** Load one domain's matrix. Throws on a malformed file rather than returning a partial one. */
export function loadDomainMatrix(domainKey: string): DomainCapabilityMatrix {
  const all = loadAllMatrices();
  const m = all.get(domainKey);
  if (!m) throw new Error(`No capability matrix for domain '${domainKey}'`);
  return m;
}

export function loadAllMatrices(): Map<string, DomainCapabilityMatrix> {
  if (cache) return cache;
  const out = new Map<string, DomainCapabilityMatrix>();
  for (const key of AGENT_DOMAIN_KEYS) {
    const p = path.join(DIR, `${key}.json`);
    if (!fs.existsSync(p)) throw new Error(`Capability matrix missing for '${key}' at ${p}`);
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as DomainCapabilityMatrix;
    if (parsed.domain_key !== key) {
      throw new Error(`Matrix at ${key}.json declares domain_key '${parsed.domain_key}'`);
    }
    assertRecordContract(key, parsed);
    out.set(key, parsed);
  }
  cache = out;
  return out;
}

/**
 * The fields every capability record MUST carry, as the amendment specifies them.
 *
 * `implementation_state` and `requirement_validation_state` are listed separately and deliberately:
 * the amendment asks for them as two distinct fields, because what exists and what a human has
 * agreed to are different questions and collapsing them is how shipped behaviour gets read as
 * validation.
 */
export const REQUIRED_CAPABILITY_FIELDS: ReadonlyArray<string> = Object.freeze([
  'capability_id', 'name', 'business_outcome', 'intended_users', 'classification', 'source',
  'supporting_evidence', 'implementation_state', 'requirement_validation_state',
  'validation_dependency', 'inputs', 'outputs', 'workflow', 'exceptions', 'required_tools',
  'human_decision', 'starting_autonomy', 'max_permitted_autonomy', 'release_behaviour',
]);

const IMPLEMENTATION_STATES = ['absent', 'partial', 'implemented', 'unknown'];
const VALIDATION_STATES = ['draft', 'confirmed', 'rejected'];

/** An unknown or repeated id would put a builder on the wrong board and look like a choice. */
function inFlightProblems(key: string, m: DomainCapabilityMatrix): string[] {
  if (m.in_flight === undefined) return [];
  if (!Array.isArray(m.in_flight)) return [`${key}: in_flight is not an array`];
  const known = new Set((m.capabilities ?? []).map((c) => c?.capability_id));
  const problems = m.in_flight
    .filter((id) => !known.has(id))
    .map((id) => `${key}: in_flight names '${id}', which is not a capability of this domain`);
  if (new Set(m.in_flight).size !== m.in_flight.length) problems.push(`${key}: in_flight repeats an id`);
  return problems;
}

/** A task with no criteria would open a story nobody can finish. */
function watchedTaskProblems(key: string, m: DomainCapabilityMatrix): string[] {
  const blank = (v: unknown): boolean => typeof v !== 'string' || v.trim() === '';
  return (m.capabilities ?? []).flatMap((c) => {
    const t = c?.agent_watched_task;
    if (!t) return [];
    const at = `${key}/${c.capability_id}: agent_watched_task`;
    const problems = (['name', 'behaviour', 'source'] as const)
      .filter((f) => blank(t[f])).map((f) => `${at} has no '${f}'`);
    if (!Array.isArray(t.acceptance_criteria) || t.acceptance_criteria.length === 0
      || t.acceptance_criteria.some(blank)) {
      problems.push(`${at} needs at least one acceptance criterion, none blank`);
    }
    return problems;
  });
}

/**
 * Enforces the record contract at LOAD time, so the loader's docblock is true.
 *
 * It was not. `JSON.parse(...) as DomainCapabilityMatrix` is an unchecked cast, and a verifier
 * proved the consequence by deleting `implementation_state` from one record: all 256 tests passed,
 * exit 0. A cast is a promise to the compiler, not a check on the data.
 */
export function assertRecordContract(key: string, m: DomainCapabilityMatrix): void {
  const problems: string[] = [];
  if (!Array.isArray(m.capabilities)) problems.push(`${key}: capabilities is not an array`);
  if (m.capabilities && m.capabilities.length === 0) {
    // An empty bucket does not mean an empty job -- the amendment says so outright -- so an empty
    // domain is a loading error rather than a finding.
    problems.push(`${key}: zero capabilities`);
  }
  for (const c of m.capabilities ?? []) {
    const id = c?.capability_id ?? '<no capability_id>';
    for (const f of REQUIRED_CAPABILITY_FIELDS) {
      if (!(f in (c as object))) problems.push(`${key}/${id}: missing '${f}'`);
    }
    if (c && !IMPLEMENTATION_STATES.includes(c.implementation_state)) {
      problems.push(`${key}/${id}: implementation_state '${c.implementation_state}' is not one of ${IMPLEMENTATION_STATES.join('|')}`);
    }
    if (c && !VALIDATION_STATES.includes(c.requirement_validation_state)) {
      problems.push(`${key}/${id}: requirement_validation_state '${c.requirement_validation_state}' is not one of ${VALIDATION_STATES.join('|')}`);
    }
  }
  problems.push(...inFlightProblems(key, m), ...watchedTaskProblems(key, m));
  if (problems.length > 0) {
    // Named, not counted: a count tells nobody which record to go and fix.
    throw new Error(`CapabilityContractViolation: ${problems.slice(0, 10).join('; ')}`
      + (problems.length > 10 ? ` (and ${problems.length - 10} more)` : ''));
  }
}

/**
 * What the owner ruled about one undomained legacy agent, and when.
 *
 * AF6.1, Ali Muwwakkil, 2026-11-01: retire the eight that have never run, absorb the eight that
 * run constantly, park the five live production-only rows.
 *
 * `ruling` is the DECISION. `disposition` is what that decision has so far been able to achieve,
 * and the two are deliberately separate, because they came apart on this very bucket:
 *
 *  - `retire` reaches a terminal `disposition: 'retired'` immediately. Nothing more is needed.
 *  - `absorb` CANNOT, because absorbing an agent means naming the domain that absorbs it, and
 *    these eight are undomained precisely because they serve two domains at once. The ruling is
 *    recorded; the row stays `unresolved` until a domain owner exists.
 *  - `parked` is an explicit deferral. It is a recorded answer, not a decision, and it must never
 *    be counted as one.
 *
 * Collapsing these into one field would let "Ali decided" stand in for "the agent has a home",
 * and sixteen rulings would read as sixteen resolved rows when only eight are.
 */
export type OwnerRuling = 'retire' | 'absorb' | 'parked';

export interface OwnerDecision {
  readonly ruling: OwnerRuling;
  readonly decided_by: string;
  readonly decided_on: string;
  /** What still stands between this ruling and a terminal disposition, where anything does. */
  readonly blocked_on?: string;
}

/**
 * What production said about this row on a named date.
 *
 * Present on every row in `_unresolved.json` since 2026-10-28 and absent from this interface
 * until 2026-11-14, which is not a harmless omission. Because no caller could read these numbers
 * off the type, the one sentence that needed them -- "N of them are live production rows" --
 * hard-coded a literal instead, and when the measurement was corrected in the data file the prose
 * kept publishing the superseded figure for seventeen days. Typing the block is what lets the
 * derivations below replace the literal.
 */
export interface LegacyRowMeasurement {
  /** ISO date the measurement was taken. Not a clock: it is a recorded fact. */
  readonly on: string;
  readonly enabled: boolean;
  readonly run_count: number;
  readonly has_run: boolean;
}

export interface UnresolvedLegacyRow {
  readonly agent_name: string;
  readonly proposed_kind: string | null;
  readonly source: string | null;
  /** `retired` is terminal. `unresolved` means this row still has no home. */
  readonly disposition: 'unresolved' | 'retired';
  readonly capability_id: null;
  readonly reason: string;
  /** Optional because a row may predate the measurement pass; never fabricated when absent. */
  readonly measured?: LegacyRowMeasurement;
  readonly owner_decision?: OwnerDecision;
}

/**
 * Rows that were enabled when production was last measured.
 *
 * "Live" means enabled, not "has run": a row can be enabled and not yet have fired, and calling
 * that one dormant would understate the blast radius of a careless retirement. A row with no
 * `measured` block is NOT counted, because an unmeasured row is unknown rather than idle.
 */
export function liveLegacyRows(bucket: UnresolvedBucket): number {
  return bucket.rows.filter((r) => r.measured?.enabled === true).length;
}

/** Total recorded runs across the bucket. Unmeasured rows contribute nothing, not a guess. */
export function legacyRunTotal(bucket: UnresolvedBucket): number {
  return bucket.rows.reduce((n, r) => n + (r.measured?.run_count ?? 0), 0);
}

/** Rows whose proposed kind is retirement. Each is required to be disabled with zero runs. */
export function retirementCandidates(bucket: UnresolvedBucket): number {
  return bucket.rows.filter((r) => r.proposed_kind === 'retire').length;
}

export interface UnresolvedBucket {
  readonly bucket: 'unresolved';
  readonly legacy_row_count: number;
  readonly needs_owner_decision: boolean;
  readonly rows: ReadonlyArray<UnresolvedLegacyRow>;
}

/**
 * The legacy rows that belong to no domain.
 *
 * They were only ever in the gitignored run directory, so "all 246 legacy rows are accounted for"
 * was unmet in anything that ships, and none of them carried a `disposition`. A run directory is
 * scratch; the claim that no legacy functionality is silently lost cannot rest on a file that is
 * not in the repository.
 *
 * The filename is underscore-prefixed because this is NOT a domain. `loadAllMatrices` reads by
 * explicit domain key, so it can never pick this up by accident.
 */
export function loadUnresolvedBucket(): UnresolvedBucket {
  const p = path.join(DIR, '_unresolved.json');
  if (!fs.existsSync(p)) throw new Error(`Unresolved legacy bucket missing at ${p}`);
  const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as UnresolvedBucket;
  const problems: string[] = [];
  if (parsed.bucket !== 'unresolved') problems.push(`bucket is '${parsed.bucket}'`);
  if (parsed.rows.length !== parsed.legacy_row_count) {
    problems.push(`legacy_row_count ${parsed.legacy_row_count} but ${parsed.rows.length} rows`);
  }
  for (const r of parsed.rows) {
    if (r.disposition !== 'unresolved' && r.disposition !== 'retired') {
      problems.push(`${r.agent_name}: disposition '${r.disposition}'`);
    }
    if (!r.reason || r.reason.trim().length === 0) problems.push(`${r.agent_name}: no reason`);

    /* A row may only leave `unresolved` on a recorded ruling. Without this, widening the
       disposition union is just a licence to mark rows retired with nobody's name on it. */
    if (r.disposition === 'retired' && !r.owner_decision) {
      problems.push(`${r.agent_name}: disposition 'retired' with no owner_decision`);
    }
    const d = r.owner_decision;
    if (d) {
      if (!d.decided_by || !d.decided_on) {
        problems.push(`${r.agent_name}: owner_decision without a decider and a date`);
      }
      if (!['retire', 'absorb', 'parked'].includes(d.ruling)) {
        problems.push(`${r.agent_name}: ruling '${d.ruling}'`);
      }
      /* The two directions that would let a ruling be misread as more than it is. */
      if (d.ruling === 'retire' && r.disposition !== 'retired') {
        problems.push(`${r.agent_name}: ruled retire but disposition is '${r.disposition}'`);
      }
      if (d.ruling !== 'retire' && r.disposition !== 'unresolved') {
        problems.push(`${r.agent_name}: ruled '${d.ruling}' but disposition is '${r.disposition}'`);
      }
      /* `absorb` and `parked` both leave work behind. Saying what is a required field, because
         "decided" with nothing named is how a ruling quietly becomes a resolution. */
      if (d.ruling !== 'retire' && !d.blocked_on) {
        problems.push(`${r.agent_name}: ruled '${d.ruling}' without naming what it is blocked on`);
      }
    }
  }

  /* The flag must follow the rows. A bucket that still holds unresolved rows while claiming no
     owner decision is needed is the exact shape of a green board over unfinished work. */
  const stillOpen = parsed.rows.some((r) => r.disposition === 'unresolved');
  if (parsed.needs_owner_decision !== stillOpen) {
    problems.push(`needs_owner_decision is ${parsed.needs_owner_decision} but `
      + `${stillOpen ? 'rows remain unresolved' : 'every row is resolved'}`);
  }

  if (problems.length > 0) throw new Error(`UnresolvedBucketViolation: ${problems.join('; ')}`);
  return parsed;
}

/** Every legacy agent name this phase accounts for: domained dispositions plus the bucket. */
export function allAccountedLegacyNames(): string[] {
  const domained = [...loadAllMatrices().values()]
    .flatMap((m) => m.legacy_dispositions.map((d) => d.agent_name));
  return [...domained, ...loadUnresolvedBucket().rows.map((r) => r.agent_name)];
}

export function allCapabilities(): CapabilityRecord[] {
  return [...loadAllMatrices().values()].flatMap((m) => [...m.capabilities]);
}

/**
 * A non-draft record must have a RECORDED confirmation behind it. Throws naming the ones that
 * do not.
 *
 * ## This REPLACES `assertDraftOnlyInvariant`, and is deliberately a superset of it
 *
 * AF11.0 is explicit that the old invariant must be replaced rather than deleted, because
 * removing a guard is not the same as satisfying it. So the old behaviour is not reimplemented
 * here, it is the EMPTY-SET CASE of this function: with nothing recorded, every non-draft record
 * is refused, which is exactly what the old check did. `assertDraftOnlyInvariant` below now calls
 * this with no recorded ids, so there is no window in which the guard is weaker, and a test
 * asserts both directions.
 *
 * The original reasoning still holds and is why the check exists at all: shipped behaviour is
 * evidence of `implementation_state`, never of requirement validation. Reese and Dara have
 * capabilities that demonstrably run in production today, and every one of them is still
 * `draft`. What changes is only that a confirmation recorded in the proper place is now
 * expressible, instead of every non-draft record being a fabrication by definition.
 *
 * ## Why the recorded ids are passed IN
 *
 * This module reads JSON files and holds no database handle, and it stays that way. The caller
 * reads the confirmation store and hands the ids over, which also means the whole check is a
 * function of its inputs and can be driven both ways by a test without a database.
 *
 * @param recordedConfirmations capability ids with a confirmation recorded in the store.
 */
export function assertConfirmationsAreRecorded(
  recordedConfirmations: ReadonlyArray<string> = [],
): void {
  const recorded = new Set(recordedConfirmations);
  const bad = allCapabilities().filter(
    (c) => c.requirement_validation_state !== 'draft' && !recorded.has(c.capability_id),
  );
  if (bad.length > 0) {
    throw new Error(
      `${bad.length} capabilities are not 'draft' and have no recorded confirmation `
      + `(${bad.slice(0, 3).map((c) => c.capability_id).join(', ')}). `
      + 'A non-draft record with nothing recorded behind it is either a fabricated approval or a '
      + 'real one that has not been recorded where it belongs.',
    );
  }
}

/**
 * The original invariant, preserved as the no-confirmations case of the check above.
 *
 * Kept so every existing caller and test keeps asserting exactly what it asserted before, and so
 * the claim "the guard was not weakened" is something the code demonstrates rather than something
 * this comment asserts.
 */
export function assertDraftOnlyInvariant(): void {
  assertConfirmationsAreRecorded([]);
}

/**
 * What a capability's validation state IS, once the confirmation store is taken into account.
 *
 * The JSON files say `draft` and AF11.0 forbids editing them, so the recorded confirmation is
 * the only thing that can make a capability confirmed today. This is the one function downstream
 * code should ask, rather than reading `requirement_validation_state` off the record directly and
 * getting `draft` forever.
 *
 * A recorded confirmation does NOT override a `rejected` record. Confirming something that was
 * rejected is a reversal, which is a different decision with a different author, and the
 * contract refuses it by name (`capability_rejected`) rather than letting it happen silently
 * here.
 */
export function effectiveValidationState(
  capability: Pick<CapabilityRecord, 'capability_id' | 'requirement_validation_state'>,
  recordedConfirmations: ReadonlyArray<string> = [],
): RequirementValidationState {
  if (capability.requirement_validation_state === 'rejected') return 'rejected';
  return recordedConfirmations.includes(capability.capability_id)
    ? 'confirmed'
    : capability.requirement_validation_state;
}

/** Counts the per-domain report needs. Three separate figures, deliberately never summed. */
export interface DomainCounts {
  readonly domain_key: string;
  readonly legacy_rows_analyzed: number;
  readonly distinct_capabilities: number;
  readonly confirmed: number;
  readonly draft: number;
  readonly unique_tools_required: number;
  readonly complete_release_coverage: number;
  readonly outstanding_manager_decisions: number;
  readonly by_classification: Record<CapabilityClassification, number>;
  readonly by_implementation: Record<ImplementationState, number>;
}

export function countsForDomain(domainKey: string): DomainCounts {
  const m = loadDomainMatrix(domainKey);
  const caps = m.capabilities;
  const tools = new Set<string>();
  for (const c of caps) for (const t of c.required_tools) tools.add(t);

  const byClass: Record<string, number> = {
    inherited: 0, existing_application: 0, manager_defined: 0, proposed_new: 0,
  };
  const byImpl: Record<string, number> = { absent: 0, partial: 0, implemented: 0, unknown: 0 };
  for (const c of caps) {
    byClass[c.classification] = (byClass[c.classification] ?? 0) + 1;
    byImpl[c.implementation_state] = (byImpl[c.implementation_state] ?? 0) + 1;
  }

  return {
    domain_key: domainKey,
    legacy_rows_analyzed: m.legacy_dispositions.length,
    distinct_capabilities: caps.length,
    confirmed: caps.filter((c) => c.requirement_validation_state === 'confirmed').length,
    draft: caps.filter((c) => c.requirement_validation_state === 'draft').length,
    unique_tools_required: tools.size,
    // A capability has complete coverage only when it declares behaviour for at least one release
    // AND is validated. Both halves matter: release behaviour with no validation is a plan nobody
    // agreed to.
    complete_release_coverage: caps.filter(
      (c) => c.release_behaviour.length > 0 && c.requirement_validation_state === 'confirmed',
    ).length,
    outstanding_manager_decisions: caps.filter((c) => c.requirement_validation_state === 'draft').length,
    by_classification: byClass as Record<CapabilityClassification, number>,
    by_implementation: byImpl as Record<ImplementationState, number>,
  };
}

export function allDomainCounts(): DomainCounts[] {
  return AGENT_DOMAIN_KEYS.map((k) => countsForDomain(k));
}

/** For tests and the handoff: reset the memoised load. */
export function __clearMatrixCache(): void {
  cache = null;
}
