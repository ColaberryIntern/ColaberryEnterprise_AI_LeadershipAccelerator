/**
 * HOW THE HUMAN WATCHES THE AGENTS, AND THE PROOF.
 *
 * `operatingModel.ts` says what shape the WORK is, and the screens follow it. This says what shape
 * the WATCHING is, and the design will follow it.
 *
 * ## Why a second claim rather than more of the first
 *
 * Every demo this pipeline has produced wears the same clothes. Measured against the shipped
 * engine: 28 design tokens, exactly one of which varies per business (`--accent`, set at one line),
 * and two typefaces written into the stylesheet. The contract says so in its own words, "one hex
 * colour, the only brand lever". So a dental practice, a loan book and a dispatch operation are set
 * in the same faces at the same scale on the same surface. Making the screens follow the business
 * changed the furniture; it could not change the room.
 *
 * The thing a design should follow is the question the person actually has, which is not "what are
 * the records" but "what are the agents doing, and am I still on top of it". That question has a
 * different answer per business, and the answer is already written down in every spec:
 * `approval.status`, `approval.required`, `autonomy_tier`, `status`, `reversible`, `recovery_ref`,
 * `occurred_at`, `actor.type`, `reason_summary` and `policy_refs` describe exactly how a person has
 * to pay attention. Nothing read them.
 *
 * ## The stronger check
 *
 * `validateOperatingModel` asks whether a citation RESOLVES: does this entity, does this field
 * exist. That is the right bar for a claim about structure. It is too low a bar here, because the
 * interesting claims are about behavior, and a path that resolves can still describe a business
 * that does not behave that way.
 *
 * So the evidence here is a closed set of SIGNALS, and the validator does not take the claim's word
 * for any of them: it recomputes each signal from the spec and refuses the claim when the signal is
 * false. A spec cannot claim `gate` because somebody wrote "approvals" in a sentence; it can claim
 * `gate` only when events in it are actually waiting on a person.
 *
 * ## MIGRATION NOTE, 5 Dec 2026: `gate`, `companion` and `ledger` each gained a requirement
 *
 * This note exists because a rule change here is a BREAKING change to any spec that states a
 * claim, and that was not obvious. `validateAttentionModel` enforces every requirement of a rule
 * regardless of which signals the claim chose to cite, so adding a requirement refuses a claim
 * that was valid the day before. The compatibility guarantee for this module is therefore a note
 * per rule change, not the preservation of signal names.
 *
 * ### What was measured
 *
 * Every event in all five published demo specs carried an approval object, so `approvals_present`
 * was true 5 times out of 5 and `agents_stop` likewise. `gate` required exactly those two, so
 * every demo in production chose `gate` and the room axis of the design carried no information at
 * all. The booleans were asking "does this exist anywhere" when the honest question is "is this
 * what the place is mostly doing": the share of work actually requiring approval ran from 10% to
 * 68% across the same corpus, and the share of actions taken by a human from 0% to 67%.
 *
 * ### What changed
 *
 *   | rule        | gained                        | meaning                                      |
 *   |-------------|-------------------------------|----------------------------------------------|
 *   | `gate`      | `approvals_dominant`          | >= 1/3 of events REQUIRE approval            |
 *   | `companion` | `human_shares_the_work`       | >= 1/3 of actions are taken by a human       |
 *   | `ledger`    | `irreversible_and_recoverable`| something cannot be undone AND recovery docs |
 *
 * Three signals were added to the closed set to express those. Nothing was removed and no existing
 * signal changed meaning, so a claim's `evidence` array never needs rewriting; what can change is
 * whether the claim is accepted.
 *
 * ### Blast radius on the day it shipped
 *
 * Zero, because the census found zero live specs stating an attention claim. That is a fact about
 * the corpus on 5 Dec 2026, not a property of the change. A spec written against the older
 * contract may need its claim revisited, and `DEMO_SPEC_CONTRACT.md` carries the same table for
 * whoever is writing one.
 *
 * Pure. No I/O.
 */

/** The six ways a person stays in tune with agents working on their behalf. */
export const ATTENTION_MODELS = [
  'wallboard', 'gate', 'ledger', 'companion', 'sentinel', 'chronicle',
] as const;
export type AttentionModelKind = (typeof ATTENTION_MODELS)[number];

/**
 * The closed set of things a claim may cite.
 *
 * Closed, and computable, for the same reason the operating-model vocabulary is closed: an open
 * set means a claim can cite something nobody can check, and an uncheckable citation is a sentence
 * rather than evidence.
 */
export const ATTENTION_SIGNALS = [
  'approvals_present',
  'no_approvals',
  'agents_autonomous',
  'agents_stop',
  'all_reversible',
  'some_irreversible',
  'recovery_documented',
  'policy_bound',
  'human_acts',
  'human_rarely_acts',
  'interleaved_turns',
  'long_gaps',
  'short_gaps',
  'causal_reasons',
  'approvals_dominant',
  'human_shares_the_work',
  'irreversible_and_recoverable',
] as const;
export type AttentionSignal = (typeof ATTENTION_SIGNALS)[number];

export interface AttentionClaim {
  kind: AttentionModelKind;
  /** One sentence, in the language of the business, about how its people watch it. */
  why: string;
  /** The signals this claim rests on. Each one is recomputed and must be true. */
  evidence: AttentionSignal[];
}

export interface AttentionModelRule {
  kind: AttentionModelKind;
  label: string;
  /** The question the person is asking when they look at the screen. */
  question: string;
  /** Every one of these must be TRUE of the spec, not merely cited. */
  requires: ReadonlyArray<{ signal: AttentionSignal; because: string }>;
}

export const ATTENTION_MODEL_RULES: ReadonlyArray<AttentionModelRule> = [
  {
    kind: 'wallboard',
    label: 'Wallboard',
    question: 'Is anything going wrong right now?',
    requires: [
      { signal: 'agents_autonomous', because: 'a wallboard watches work that proceeds without being released' },
      { signal: 'no_approvals', because: 'anything waiting on a person belongs on a queue, not on a wall' },
    ],
  },
  {
    kind: 'gate',
    label: 'Gate',
    question: 'What is waiting on me?',
    requires: [
      { signal: 'approvals_present', because: 'a gate exists only where work actually stops for a person' },
      { signal: 'agents_stop', because: 'something must be able to stop, or there is no gate to draw' },
      { signal: 'approvals_dominant', because: 'waiting on a person has to be what this place MOSTLY does, not something that happened once' },
    ],
  },
  {
    kind: 'ledger',
    label: 'Ledger',
    question: 'What did it do, and can I prove it?',
    requires: [
      { signal: 'recovery_documented', because: 'an audit surface is only honest where a mistake can be walked back' },
      { signal: 'policy_bound', because: 'the record matters because a rule governs it' },
      { signal: 'irreversible_and_recoverable', because: 'proving what happened matters most where something could not simply be undone' },
    ],
  },
  {
    kind: 'companion',
    label: 'Companion',
    question: 'What are we doing together?',
    requires: [
      { signal: 'interleaved_turns', because: 'pairing means a person and an agent touch the same piece of work' },
      { signal: 'human_acts', because: 'a companion with no human turns is just an agent running alone' },
      { signal: 'human_shares_the_work', because: 'a person who touches one item in fifty is supervising, not accompanying' },
    ],
  },
  {
    kind: 'sentinel',
    label: 'Sentinel',
    question: 'Tell me only when it matters.',
    requires: [
      { signal: 'agents_autonomous', because: 'a sentinel watches something that runs without supervision' },
      { signal: 'human_rarely_acts', because: 'if a person is acting constantly, silence is not the normal state' },
    ],
  },
  {
    kind: 'chronicle',
    label: 'Chronicle',
    question: 'What happened while I was away?',
    requires: [
      { signal: 'causal_reasons', because: 'a story needs every step to say why it happened' },
      { signal: 'long_gaps', because: 'it is read after the fact, not watched as it happens' },
    ],
  },
];

export function attentionRequirementsFor(kind: AttentionModelKind): AttentionModelRule {
  const rule = ATTENTION_MODEL_RULES.find((r) => r.kind === kind);
  // Unreachable through the type, reachable through JSON. A spec is untrusted input.
  if (!rule) throw new Error(`no rule for attention model "${kind}"`);
  return rule;
}

/** The shape this module needs from a spec. Deliberately minimal so a test can build one. */
export interface SpecEventView {
  occurred_at?: string;
  work_id?: string;
  /*
   * `reason_summary` and `actor.type`, spelled as the CONTRACT spells them.
   *
   * The first draft of this module read `reason` and `actor.kind`, which are the names a person
   * reaches for and are not the names in `DemoEventSchema`. Every actor signal would have been
   * false and every stream would have failed the story test, silently, because an absent field
   * reads as "no humans here" rather than as an error. The contract caught it at the first store
   * test, which is the cheapest place it could have been caught.
   */
  reason_summary?: string;
  reversible?: boolean;
  recovery_ref?: string | null;
  policy_refs?: string[];
  actor?: { type?: string };
  approval?: { status?: string; required?: boolean };
  autonomy_tier?: string;
  status?: string;
}

/*
 * EVERY signal comes from the event stream, and none from an agent roster.
 *
 * Two reasons, and the second is the one that would have shipped a dead validator.
 *
 * First, the contract says so in its own words: "Autonomy is attached to an ACTION, never to an
 * agent as a personality trait." An agent that describes itself as autonomous and never acts
 * autonomously is exactly the claim this module exists to refuse, so reading its self-description
 * would be reading the wrong end of the thing.
 *
 * Second, `DemoSpecSchema` has no `agents` key. It is a closed object, Zod strips what it does not
 * declare, and `persistConnectedDemoSpec` validates the PARSED spec. An earlier draft of this
 * module read `view.agents`, which is therefore always absent at the one boundary that matters:
 * `agents_stop` could never be true, and every `gate` and `sentinel` claim would have been refused
 * forever, with a message blaming the business rather than the reader. The same stripping already
 * bit `kit_version` and `source` on this contract, which is why that trap is written down there.
 */
export interface SpecAttentionView {
  events?: SpecEventView[];
}

export interface AttentionProblem {
  path: string;
  message: string;
}

/** Below this many minutes between actions, the work is watched rather than read. */
export const SHORT_GAP_MINUTES = 30;
/** Above this many minutes, nobody is sitting in front of it waiting. */
export const LONG_GAP_MINUTES = 240;
/** At or below this share of actions being human, a person is watching rather than working. */
export const RARE_HUMAN_SHARE = 0.2;

/** At or above this share of work REQUIRING approval, stopping for a person is what this place does. */
export const APPROVALS_DOMINANT_SHARE = 1 / 3;

/** At or above this share of actions being human, the person is a participant, not a supervisor. */
export const SHARED_WORK_HUMAN_SHARE = 1 / 3;

const minutesBetween = (a: string, b: string): number | null => {
  const x = Date.parse(a);
  const y = Date.parse(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return Math.abs(y - x) / 60000;
};

/**
 * The median gap between actions, in minutes, or null when it cannot be known.
 *
 * Median rather than mean, because one overnight pause between two busy days would drag a mean
 * across the boundary between "watched" and "read" and change the whole design on the strength of
 * a single gap.
 */
export function medianGapMinutes(events: SpecEventView[]): number | null {
  const stamps = events
    .map((e) => e.occurred_at)
    .filter((s): s is string => typeof s === 'string' && Number.isFinite(Date.parse(s)))
    .sort();
  if (stamps.length < 3) return null;
  const gaps: number[] = [];
  for (let i = 1; i < stamps.length; i += 1) {
    const g = minutesBetween(stamps[i - 1], stamps[i]);
    if (g !== null) gaps.push(g);
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
}

/**
 * Recompute every signal from the spec itself.
 *
 * This is the part that makes the claim checkable rather than decorative. Nothing here reads the
 * claim; it reads the business.
 */
export function computeSignals(view: SpecAttentionView): Record<AttentionSignal, boolean> {
  const events = (view.events || []).filter((e): e is SpecEventView => !!e && typeof e === 'object');
  const n = events.length;

  const approvals = events.filter((e) => {
    const s = e.approval && e.approval.status;
    return s === 'pending' || s === 'granted' || s === 'denied';
  });
  const humanEvents = events.filter((e) => e.actor && e.actor.type === 'human');
  const gap = medianGapMinutes(events);

  /*
   * Turns, not merely co-occurrence. A human and an agent both appearing somewhere in the stream
   * says nothing; both touching the SAME piece of work is what pairing means, and it is the one
   * signal that cannot be faked by having two kinds of actor in the file.
   */
  const byWork = new Map<string, Set<string>>();
  for (const e of events) {
    const id = e.work_id;
    const kind = e.actor && e.actor.type;
    if (typeof id !== 'string' || !id || typeof kind !== 'string') continue;
    if (!byWork.has(id)) byWork.set(id, new Set());
    byWork.get(id)!.add(kind);
  }
  const interleaved = [...byWork.values()].some((kinds) => kinds.has('human') && kinds.size > 1);

  return {
    approvals_present: approvals.length > 0,
    no_approvals: n > 0 && approvals.length === 0,
    // An action taken at a high tier that nobody had to release: the agent moved on its own.
    agents_autonomous: events.some(
      (e) => (e.autonomy_tier === 'A3' || e.autonomy_tier === 'A4') && !(e.approval && e.approval.required === true),
    ),
    // Something in this stream can halt: work held for a person, or work that was called off.
    agents_stop: events.some(
      (e) => (e.approval && e.approval.required === true) || e.status === 'canceled' || e.status === 'reverted',
    ),
    all_reversible: n > 0 && events.every((e) => e.reversible === true),
    some_irreversible: events.some((e) => e.reversible === false),
    recovery_documented: events.some((e) => typeof e.recovery_ref === 'string' && e.recovery_ref.trim().length > 0),
    policy_bound: events.some((e) => Array.isArray(e.policy_refs) && e.policy_refs.length > 0),
    human_acts: humanEvents.length > 0,
    human_rarely_acts: n > 0 && humanEvents.length / n <= RARE_HUMAN_SHARE,
    interleaved_turns: interleaved,
    long_gaps: gap !== null && gap >= LONG_GAP_MINUTES,
    short_gaps: gap !== null && gap <= SHORT_GAP_MINUTES,
    causal_reasons: n > 0 && events.every((e) => typeof e.reason_summary === 'string' && e.reason_summary.trim().length > 0),
    /*
     * The three share-based signals, added 5 Dec after measuring the live corpus.
     *
     * The booleans above ask "does this exist at all". On real specs that turned out to be the
     * wrong question. Every event in all five published demos carries an approval object, so
     * `approvals_present` and `agents_stop` were true 5 times out of 5 and carried no
     * information whatsoever. `gate` requires exactly those two, so every demo in production
     * chose `gate` and the room axis differentiated nothing.
     *
     * What does vary is PROPORTION. The share of work actually requiring approval ran from 10%
     * to 68% across those five, and the human share from 0% to 67%. The honest question is not
     * "is there an approval anywhere" but "is stopping for a person what this place mostly
     * does". `RARE_HUMAN_SHARE` was already the precedent for asking it that way.
     */
    approvals_dominant: n > 0
      && events.filter((e) => e.approval && e.approval.required === true).length / n >= APPROVALS_DOMINANT_SHARE,
    human_shares_the_work: n > 0 && humanEvents.length / n >= SHARED_WORK_HUMAN_SHARE,
    /*
     * Both halves, on the same stream. A ledger is the room for work that can do real damage AND
     * documents how to undo it; either alone is a different place. Kept as one signal rather than
     * two because it is the CONJUNCTION that identifies the room, and a rule listing both
     * separately would read as two independent reasons when it is really one.
     */
    irreversible_and_recoverable: events.some((e) => e.reversible === false)
      && events.some((e) => typeof e.recovery_ref === 'string' && e.recovery_ref.trim().length > 0),
  };
}

/**
 * Check a claim against the spec that carries it.
 *
 * Returns every problem rather than the first, for the same reason the operating-model validator
 * does: a caller about to refuse deserves to know all of what was wrong, and one message at a time
 * means one fix at a time and a second rejection.
 */
export function validateAttentionModel(
  claim: unknown,
  view: SpecAttentionView,
): AttentionProblem[] {
  const problems: AttentionProblem[] = [];
  const push = (path: string, message: string): void => { problems.push({ path, message }); };

  if (!claim || typeof claim !== 'object' || Array.isArray(claim)) {
    push('app.attention_model', 'must be an object stating kind, why and evidence');
    return problems;
  }
  const c = claim as Partial<AttentionClaim>;

  if (!c.kind || !ATTENTION_MODELS.includes(c.kind as AttentionModelKind)) {
    push(
      'app.attention_model.kind',
      `"${String(c.kind)}" is not one of ${ATTENTION_MODELS.join(', ')}`,
    );
    return problems;
  }

  if (typeof c.why !== 'string' || !c.why.trim()) {
    push('app.attention_model.why', 'must say in one sentence how the people here watch this work');
  }

  if (!Array.isArray(c.evidence) || !c.evidence.length) {
    push('app.attention_model.evidence', 'must cite at least one signal');
  }

  const signals = computeSignals(view);
  const rule = attentionRequirementsFor(c.kind as AttentionModelKind);

  /*
   * EVERY CITED SIGNAL MUST BE TRUE, not merely spelled correctly.
   *
   * This is where this validator is stricter than its operating-model sibling. There a citation
   * had to resolve; here it has to HOLD. A claim that cites `approvals_present` for a spec whose
   * events never wait on anyone is refused, and the refusal names the signal.
   */
  (Array.isArray(c.evidence) ? c.evidence : []).forEach((sig, i) => {
    const at = `app.attention_model.evidence[${i}]`;
    if (typeof sig !== 'string' || !ATTENTION_SIGNALS.includes(sig as AttentionSignal)) {
      push(at, `"${String(sig)}" is not a signal this engine can check`);
      return;
    }
    if (!signals[sig as AttentionSignal]) {
      push(at, `"${sig}" is cited but is not true of this spec`);
    }
  });

  /*
   * And the kind's own requirements must hold, whether or not the claim thought to cite them.
   * Otherwise a claim could pass by citing one true thing and staying silent about the rest.
   */
  for (const need of rule.requires) {
    if (!signals[need.signal]) {
      push(
        'app.attention_model',
        `${rule.label} needs "${need.signal}" to be true, because ${need.because}`,
      );
    }
  }

  return problems;
}
