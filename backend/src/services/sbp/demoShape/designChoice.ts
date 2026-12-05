import {
  ATTENTION_MODEL_RULES,
  computeSignals,
  type AttentionModelKind,
  type AttentionSignal,
  type SpecAttentionView,
} from './attentionModel';
import {
  REGISTER_KINDS,
  proveRegister,
  type RegisterKind,
  type RegisterProof,
} from './designRegisters';

/**
 * designChoice - work out which room and which trade a spec has EARNED, when it states neither.
 *
 * ## Why this module exists, which is the uncomfortable part
 *
 * On 4 December 2026 the live database held five published demo specs. Zero stated an
 * `attention_model`. Zero stated a `register`. Zero stated a `design` or an `accent`. Three stated
 * an `operating_model`, which decides SCREENS and never reaches the stylesheet.
 *
 * So D1 through D3 shipped, merged, went live, and dressed nothing. Every demo fell through to the
 * engine default, which is the sameness the whole ladder was started to fix. The renderer reads
 * `app.attention_model.kind` and `app.register.kind`; `scaffold-demo-spec.mjs` emits
 * `operating_model` and stops; the brief in `connectedDemoStory.ts` never asks for an attention
 * claim. The half that CHECKS a claim was built. The half that supplies one was not.
 *
 * ## Why deriving is not the same as guessing
 *
 * The D4 work verified a stated claim rather than picking one, on the reasoning that a tie-break
 * would be the engine guessing. That reasoning is what produced a system that differentiates
 * nothing, so it is reversed here, and the D4 ticket's own words ("derived from entity nouns,
 * guardrail language, the systems it plugs into and the persona's role") were right the first time.
 *
 * The evidence bar does not move. `computeSignals` recomputes fourteen behavioral signals from the
 * event stream, and a room is only reachable when every signal its rule requires is actually TRUE
 * of this spec. `proveRegister` counts markers across four evidence sources, and a trade is only
 * reachable at two distinct markers in two distinct sources. Nothing here lowers either bar or
 * invents evidence. The only thing that changes is where the KIND comes from: the spec's prose, or
 * the spec's own content. Deriving reads the harder-to-fake end of the thing.
 *
 * A stated claim still wins, because inference must never beat a statement.
 *
 * ## What this does NOT fix, measured on the same five specs
 *
 * Run against the live specs the day it was written, this took them from ONE look to THREE. That
 * is the improvement and it needed no demo regenerated. It is also only half a fix, and the half
 * it misses should be written here rather than discovered later:
 *
 *   room:  gate, gate, gate, gate, gate
 *   trade: civic, civic, civic, clinical, none
 *
 * Every one of the five chose `gate`, so the room axis is currently carrying nothing and the
 * trade axis is doing all the work. The cause is not the tie-break: it is that `gate`'s rule is
 * the easiest in the vocabulary to satisfy, needing only `approvals_present` and `agents_stop`,
 * and the scaffold gives nearly every business an approvals queue. Four of the five qualified for
 * three or four rooms at once.
 *
 * That is a statement about the RULES in `attentionModel.ts`, not about choosing, and it should
 * not be fixed by quietly reordering `TIE_BREAK_ORDER` until the sample looks varied, which would
 * be tuning the answer to the five specs that happen to exist today. D8, the distinctness gate, is
 * the ticket that measures sameness across many plans; the right order is to let it quantify this
 * and then tighten the rules against a number. Recorded here so the next reader does not mistake
 * three looks for a solved problem.
 *
 * ## Pure. No I/O. No DOM.
 */

/**
 * The two signals that assert something is NOT happening.
 *
 * This list is the whole tie-break, so it is worth being exact about. `no_approvals` is true when
 * a stream contains zero approvals. `human_rarely_acts` is true when humans take at most a small
 * share of the actions. Both are claims about absence, and an absence is the weaker kind of
 * evidence: it is also what you get from a thin stream, a partial export, or a business that
 * simply has not modeled its approvals yet.
 *
 * `all_reversible` is deliberately NOT here. It reads like an absence and is not one: it is a
 * universal over events that each had to state `reversible: true`, so every event positively
 * asserted it. Classifying it as an absence would penalize a rule for evidence that was actually
 * supplied.
 */
export const ABSENCE_SIGNALS: ReadonlyArray<AttentionSignal> = ['no_approvals', 'human_rarely_acts'];

/**
 * The order a tie is settled in, after the absence rule has had its say.
 *
 * Ties are not an edge case. A stream with autonomous agents, no approvals and few human actions
 * satisfies WALLBOARD and SENTINEL at once, and that is an ordinary shape for a monitoring
 * business. Refusing on a tie would mean the engine default, which is the sameness being fixed, so
 * something has to break it and the something has to be written down.
 *
 * The order is by how directly the person is implicated in the work, strongest first. A room that
 * says "this has stopped and is waiting on you" is making a larger claim about the reader's
 * relationship to the work than one that says "glance at this occasionally", and the larger claim
 * should win when both are true, because the smaller one is still true inside it: a gate is also
 * somewhere you can glance, while a wallboard is not somewhere work waits for you.
 */
export const TIE_BREAK_ORDER: ReadonlyArray<AttentionModelKind> = [
  'gate', // work has stopped and a named person is the thing it is stopped on
  'companion', // a person and an agent are both touching the same piece of work
  'ledger', // a rule governs the record and a mistake can be walked back
  'chronicle', // it is read after the fact, by somebody catching up
  'sentinel', // silence is the normal state, and the measure says how silent
  'wallboard', // the weakest claim: nothing is waiting, so just watch it
];

export interface AttentionChoice {
  kind: AttentionModelKind;
  /** The signals this room's rule required, every one of them recomputed as true. */
  signals: AttentionSignal[];
  /** The other rooms this spec also qualified for, in the order they lost. */
  alternatives: AttentionModelKind[];
  /** Why this one, in one sentence, including what it beat and on what grounds. */
  why: string;
}

export interface RegisterChoice {
  kind: RegisterKind;
  proof: RegisterProof;
  /** The other trades this spec also proved, in the order they lost. */
  alternatives: RegisterKind[];
  why: string;
}

/** How many of a rule's requirements rest on something being present rather than absent. */
function presenceCount(kind: AttentionModelKind): number {
  const rule = ATTENTION_MODEL_RULES.find((r) => r.kind === kind);
  if (!rule) return 0;
  return rule.requires.filter((r) => !ABSENCE_SIGNALS.includes(r.signal)).length;
}

function tieRank(kind: AttentionModelKind): number {
  const i = TIE_BREAK_ORDER.indexOf(kind);
  // A kind missing from the order would otherwise silently sort first. Sort it last instead, so a
  // vocabulary that grows without this list being updated degrades visibly rather than quietly.
  return i === -1 ? TIE_BREAK_ORDER.length : i;
}

/**
 * Every room whose rule is wholly satisfied by this spec, strongest first.
 *
 * Exported because the losers are as interesting as the winner: D6's justification block has to be
 * able to say what the design was chosen OVER, and a gate that cannot name its alternatives is
 * giving a description rather than a reason.
 */
export function qualifyingAttentionModels(view: SpecAttentionView): AttentionModelKind[] {
  const signals = computeSignals(view);
  return ATTENTION_MODEL_RULES
    .filter((rule) => rule.requires.every((r) => signals[r.signal] === true))
    .map((rule) => rule.kind)
    .sort((a, b) => presenceCount(b) - presenceCount(a) || tieRank(a) - tieRank(b));
}

/**
 * Choose the room this spec has earned, or null when it has earned none.
 *
 * Null is a real answer and not a failure: a spec whose stream supports no room renders exactly
 * what it renders today. The alternative, dressing it in the nearest room, would be the engine
 * asserting something about a business it cannot actually see.
 */
export function chooseAttentionModel(view: SpecAttentionView): AttentionChoice | null {
  const qualifying = qualifyingAttentionModels(view);
  if (!qualifying.length) return null;

  const [kind, ...alternatives] = qualifying;
  const rule = ATTENTION_MODEL_RULES.find((r) => r.kind === kind)!;
  const signals = rule.requires.map((r) => r.signal);
  const beaten = alternatives[0];

  let why = `${rule.label} because ${rule.requires.map((r) => r.because).join(', and ')}`;
  if (beaten) {
    const mine = presenceCount(kind);
    const theirs = presenceCount(beaten);
    why += mine > theirs
      ? `. Chosen over ${beaten} because every requirement here rests on something the stream shows happening, while ${beaten} rests partly on something not happening`
      : `. Chosen over ${beaten} because it makes the larger claim about what this work asks of the person, and the smaller claim is still true inside it`;
  }
  return { kind, signals, alternatives, why: `${why}.` };
}

/**
 * Every trade this spec proves, best supported first.
 *
 * Ordered by weight of evidence rather than by a written list, because unlike the rooms, a trade's
 * evidence is already a count: markers found, and how many of the four sources carried them. More
 * markers in more places is straightforwardly a better-supported claim, so there is no judgment
 * for a precedence list to encode. The vocabulary order only ever settles an exact draw, and it is
 * used rather than a coin so that the same spec always renders the same bytes.
 */
export function rankRegisters(spec: unknown): RegisterProof[] {
  return REGISTER_KINDS
    .map((kind) => proveRegister(kind, spec))
    .filter((p): p is RegisterProof => !!p && p.proven)
    .sort((a, b) => (
      b.markers.length - a.markers.length
      || b.sources.length - a.sources.length
      || REGISTER_KINDS.indexOf(a.kind) - REGISTER_KINDS.indexOf(b.kind)
    ));
}

/**
 * Choose the trade this spec has earned, or null when it has proved none.
 *
 * A spec whose nouns support two trades is not an error. Some businesses genuinely are both: a
 * hospital's billing desk is clinical and financial at once. The stronger evidence wins and the
 * other is recorded as what it beat, which is a better answer than refusing to dress a demo that
 * gave us MORE evidence than the bar asked for.
 */
export function chooseRegister(spec: unknown): RegisterChoice | null {
  const ranked = rankRegisters(spec);
  if (!ranked.length) return null;

  const [proof, ...rest] = ranked;
  const alternatives = rest.map((p) => p.kind);
  const beaten = rest[0];

  let why = `${proof.kind} on ${proof.markers.length} markers (${proof.markers.join(', ')}) `
    + `across ${proof.sources.length} of four evidence sources (${proof.sources.join(', ')})`;
  if (beaten) {
    why += `. Chosen over ${beaten.kind}, which proved ${beaten.markers.length} markers across `
      + `${beaten.sources.length}`;
  }
  return { kind: proof.kind, proof, alternatives, why: `${why}.` };
}
