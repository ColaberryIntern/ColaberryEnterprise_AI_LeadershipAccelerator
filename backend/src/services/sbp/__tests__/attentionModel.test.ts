/**
 * A claim about how people watch the work has to be TRUE, not merely spelled correctly.
 *
 * This is the half of the design fix that has to land before any pixel depends on it. Every demo
 * built so far wears the same clothes because the engine has 28 design tokens and one of them
 * varies; the design needs something to follow, and this is it.
 *
 * The bar here is deliberately higher than its operating-model sibling. There, evidence is a set
 * of PATHS and the question is whether they resolve. Here, evidence is a set of SIGNALS about
 * behavior, and the question is whether they HOLD, so the validator recomputes each one from the
 * spec rather than believing the claim. Most of what follows is about that difference.
 */
import {
  validateAttentionModel,
  computeSignals,
  medianGapMinutes,
  ATTENTION_MODELS,
  ATTENTION_MODEL_RULES,
  ATTENTION_SIGNALS,
  attentionRequirementsFor,
  type SpecAttentionView,
} from '../demoShape/attentionModel';

/** An action, with only what this module reads. */
const ev = (over: Partial<NonNullable<SpecAttentionView['events']>[number]> = {}) => ({
  occurred_at: '2026-01-05T09:00:00Z',
  work_id: 'g1',
  reason_summary: 'The shift was still uncovered.',
  reversible: true,
  recovery_ref: null,
  policy_refs: [] as string[],
  actor: { type: 'agent' },
  approval: { required: false, status: 'not_required' },
  autonomy_tier: 'A2',
  status: 'succeeded',
  ...over,
});

/** Minutes apart, so a view can state its own tempo without arithmetic in the test. */
const spread = (count: number, minutes: number, over = {}) =>
  Array.from({ length: count }, (_, i) =>
    ev({ occurred_at: new Date(Date.UTC(2026, 0, 5, 6, 0) + i * minutes * 60000).toISOString(), ...over }));

describe('the signals are computed from the business, not read from the claim', () => {
  it('sees work waiting on a person, and its absence', () => {
    expect(computeSignals({ events: [ev({ approval: { status: 'pending' } })] }).approvals_present).toBe(true);
    expect(computeSignals({ events: [ev()] }).approvals_present).toBe(false);
    expect(computeSignals({ events: [ev()] }).no_approvals).toBe(true);
  });

  it('calls nothing "no approvals" when there is nothing at all', () => {
    // An empty stream is not a business where nothing waits on anyone; it is a spec with no events.
    expect(computeSignals({ events: [] }).no_approvals).toBe(false);
    expect(computeSignals({ events: [] }).all_reversible).toBe(false);
  });

  it('reads autonomy from the TIER of an action nobody had to release', () => {
    /*
     * Not from an agent calling itself autonomous. The contract puts autonomy on the action on
     * purpose, and an agent roster never reaches this module anyway: `DemoSpecSchema` has no
     * `agents` key, so Zod strips it and the store validates a spec that does not have one.
     */
    expect(computeSignals({ events: [ev({ autonomy_tier: 'A4' })] }).agents_autonomous).toBe(true);
    expect(computeSignals({ events: [ev({ autonomy_tier: 'A1' })] }).agents_autonomous).toBe(false);
  });

  it('does not call a high tier autonomous when the action still waited on a person', () => {
    const held = ev({ autonomy_tier: 'A4', approval: { required: true, status: 'pending' } });
    expect(computeSignals({ events: [held] }).agents_autonomous).toBe(false);
  });

  it('reads stopping from work held for a person, or called off', () => {
    expect(computeSignals({ events: [ev({ approval: { required: true, status: 'pending' } })] }).agents_stop).toBe(true);
    expect(computeSignals({ events: [ev({ status: 'canceled' })] }).agents_stop).toBe(true);
    expect(computeSignals({ events: [ev({ status: 'reverted' })] }).agents_stop).toBe(true);
    expect(computeSignals({ events: [ev()] }).agents_stop).toBe(false);
  });

  it('counts how often a person acts, as a share rather than a number', () => {
    const mostly = [...spread(9, 10), ev({ actor: { type: 'human' } })];
    expect(computeSignals({ events: mostly }).human_rarely_acts).toBe(true);
    const half = [...spread(5, 10), ...spread(5, 10, { actor: { type: 'human' } })];
    expect(computeSignals({ events: half }).human_rarely_acts).toBe(false);
  });

  it('requires turns on the SAME work for pairing, not merely two kinds of actor', () => {
    /*
     * The signal that cannot be faked by having both kinds of actor somewhere in the file. A
     * person and an agent each doing their own separate things is not pairing.
     */
    const apart = [ev({ work_id: 'a' }), ev({ work_id: 'b', actor: { type: 'human' } })];
    expect(computeSignals({ events: apart }).interleaved_turns).toBe(false);
    const together = [ev({ work_id: 'a' }), ev({ work_id: 'a', actor: { type: 'human' } })];
    expect(computeSignals({ events: together }).interleaved_turns).toBe(true);
  });

  it('measures tempo by the median gap, so one overnight pause cannot move it', () => {
    /*
     * A mean would. Nine actions a few minutes apart plus one fourteen-hour gap averages out to
     * "read after the fact" and would change the entire design on the strength of one night.
     */
    const busy = spread(9, 5);
    busy.push(ev({ occurred_at: '2026-01-06T06:00:00Z' }));
    const s = computeSignals({ events: busy });
    expect(s.short_gaps).toBe(true);
    expect(s.long_gaps).toBe(false);
  });

  it('knows a day-apart stream from a minutes-apart one', () => {
    expect(computeSignals({ events: spread(5, 600) }).long_gaps).toBe(true);
    expect(computeSignals({ events: spread(5, 600) }).short_gaps).toBe(false);
  });

  it('says nothing about tempo when there is too little to go on', () => {
    expect(medianGapMinutes([ev(), ev()])).toBeNull();
    const s = computeSignals({ events: [ev(), ev()] });
    expect(s.long_gaps).toBe(false);
    expect(s.short_gaps).toBe(false);
  });

  it('ignores a timestamp it cannot parse rather than guessing a date', () => {
    expect(medianGapMinutes([ev({ occurred_at: 'tuesday morning' }), ev(), ev()])).toBeNull();
  });

  it('requires EVERY action to carry a reason before calling the stream a story', () => {
    const mostly = [...spread(4, 10), ev({ reason_summary: '' })];
    expect(computeSignals({ events: mostly }).causal_reasons).toBe(false);
    expect(computeSignals({ events: spread(4, 10) }).causal_reasons).toBe(true);
  });

  it('reads recovery and policy from the actions that carry them', () => {
    const s = computeSignals({
      events: [ev({ recovery_ref: 'runbook/7', policy_refs: ['GDPR-6'], reversible: false })],
    });
    expect(s.recovery_documented).toBe(true);
    expect(s.policy_bound).toBe(true);
    expect(s.some_irreversible).toBe(true);
    expect(s.all_reversible).toBe(false);
  });
});

describe('a claim is refused unless the business actually behaves that way', () => {
  const GATE_VIEW: SpecAttentionView = {
    events: [ev({ approval: { required: true, status: 'pending' } }), ev()],
  };

  it('accepts a claim every one of whose signals holds', () => {
    expect(validateAttentionModel(
      { kind: 'gate', why: 'Nothing is sent until the practice manager releases it.', evidence: ['approvals_present', 'agents_stop'] },
      GATE_VIEW,
    )).toEqual([]);
  });

  it('REFUSES a cited signal that is not true, and names it', () => {
    /*
     * The assertion this whole module exists for. The claim is well formed, the signal is spelled
     * correctly, and it is false of this spec.
     */
    const problems = validateAttentionModel(
      { kind: 'gate', why: 'We approve everything.', evidence: ['approvals_present', 'long_gaps'] },
      GATE_VIEW,
    );
    expect(problems.map((p) => p.message).join(' ')).toContain('"long_gaps" is cited but is not true');
  });

  it('REFUSES a kind whose own requirements do not hold, even when the claim stays quiet about them', () => {
    // Citing one true thing and saying nothing about the rest is the obvious way past a checker
    // that only reads the evidence list, so the rule is checked whether or not it was cited.
    const noApprovals: SpecAttentionView = { events: [ev({ autonomy_tier: 'A4' }), ev()] };
    const problems = validateAttentionModel(
      { kind: 'gate', why: 'It feels like a queue.', evidence: ['agents_autonomous'] },
      noApprovals,
    );
    expect(problems.map((p) => p.message).join(' ')).toContain('Gate needs "approvals_present"');
  });

  it('refuses a wallboard for a business where work waits on a person', () => {
    const problems = validateAttentionModel(
      { kind: 'wallboard', why: 'We watch it on the wall.', evidence: ['no_approvals'] },
      GATE_VIEW,
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.map((p) => p.message).join(' ')).toContain('no_approvals');
  });

  it('refuses a chronicle for work that happens minutes apart', () => {
    const fast: SpecAttentionView = { events: spread(6, 4, { autonomy_tier: 'A4' }) };
    const problems = validateAttentionModel(
      { kind: 'chronicle', why: 'People read it in the morning.', evidence: ['causal_reasons'] },
      fast,
    );
    expect(problems.map((p) => p.message).join(' ')).toContain('long_gaps');
  });

  it('refuses a kind outside the vocabulary, and names the ones it knows', () => {
    const problems = validateAttentionModel({ kind: 'dashboard', why: 'x', evidence: ['human_acts'] }, GATE_VIEW);
    expect(problems[0].path).toBe('app.attention_model.kind');
    expect(problems[0].message).toContain('wallboard');
  });

  it('refuses a signal this engine cannot check', () => {
    const problems = validateAttentionModel(
      { kind: 'gate', why: 'ok', evidence: ['approvals_present', 'feels_calm'] },
      GATE_VIEW,
    );
    expect(problems.map((p) => p.message).join(' ')).toContain('not a signal this engine can check');
  });

  it('refuses a claim with no reason and a claim with no evidence', () => {
    expect(validateAttentionModel({ kind: 'gate', why: '  ', evidence: ['approvals_present', 'agents_stop'] }, GATE_VIEW)
      .some((p) => p.path.endsWith('.why'))).toBe(true);
    expect(validateAttentionModel({ kind: 'gate', why: 'ok', evidence: [] }, GATE_VIEW)
      .some((p) => p.path.endsWith('.evidence'))).toBe(true);
  });

  it('returns every problem at once, not the first', () => {
    // A caller about to refuse deserves all of it; one at a time means one fix and a second refusal.
    const problems = validateAttentionModel(
      { kind: 'companion', why: '', evidence: ['long_gaps', 'nonsense'] },
      { events: [ev()] },
    );
    expect(problems.length).toBeGreaterThanOrEqual(4);
  });

  it('survives a claim that is not an object at all', () => {
    for (const bad of [null, undefined, 42, 'gate', []]) {
      expect(() => validateAttentionModel(bad, GATE_VIEW)).not.toThrow();
      expect(validateAttentionModel(bad, GATE_VIEW).length).toBeGreaterThan(0);
    }
  });
});

describe('the vocabulary stays closed and complete', () => {
  it('has a rule for every model, and no rule for anything else', () => {
    expect(ATTENTION_MODEL_RULES.map((r) => r.kind).sort()).toEqual([...ATTENTION_MODELS].sort());
  });

  it('every rule requires only signals the engine can compute', () => {
    // A requirement naming a signal nothing computes would be a rule that can never be satisfied.
    for (const rule of ATTENTION_MODEL_RULES) {
      for (const need of rule.requires) {
        expect(ATTENTION_SIGNALS).toContain(need.signal);
        expect(need.because.length).toBeGreaterThan(20);
      }
    }
  });

  it('every model states the question its reader is asking', () => {
    // The question is what the design has to answer, so a model without one is a label.
    for (const kind of ATTENTION_MODELS) {
      expect(attentionRequirementsFor(kind).question.length).toBeGreaterThan(10);
    }
  });

  it('refuses to look up a kind it does not have', () => {
    expect(() => attentionRequirementsFor('nope' as never)).toThrow();
  });
});
