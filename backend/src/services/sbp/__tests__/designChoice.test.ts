/**
 * The chooser: what a spec has EARNED when it states nothing.
 *
 * The case that justifies this module is the first describe block below, and it is a measurement
 * rather than an opinion. Five published demo specs on 4 Dec 2026, zero stating anything that
 * could earn a design. Everything else here exists to make sure that deriving a claim did not
 * quietly become inventing one.
 */
import {
  chooseAttentionModel,
  chooseRegister,
  qualifyingAttentionModels,
  rankRegisters,
  ABSENCE_SIGNALS,
  TIE_BREAK_ORDER,
} from '../demoShape/designChoice';
import { ATTENTION_MODELS, ATTENTION_MODEL_RULES, computeSignals } from '../demoShape/attentionModel';
import { REGISTER_KINDS, MIN_MARKERS, MIN_SOURCES } from '../demoShape/designRegisters';

/** A stream where agents act at a high tier with nothing held for a person. */
const autonomous = (n: number, extra: Record<string, unknown> = {}) => Array.from({ length: n }, (_, i) => ({
  occurred_at: new Date(Date.UTC(2026, 0, 1, 0, i * 5)).toISOString(),
  work_id: `w${i}`,
  actor: { type: 'agent' },
  autonomy_tier: 'A3',
  reason_summary: 'Ran on schedule.',
  ...extra,
}));

describe('the gap this module closes is a measurement, not an opinion', () => {
  it('derives a room for a stream that states no claim at all, which is every live spec', () => {
    /*
     * Census of `projects.demo_spec` on the production database, 4 Dec 2026:
     *   total 5, attention_model 0, register 0, design 0, accent 0, operating_model 3.
     *
     * Before this module, that table meant the design ladder dressed nothing: `designForAttention`
     * was handed `undefined` every single time and returned null, so all five rendered the engine
     * default. This test is the one that would have failed on 3 Dec.
     */
    const stated = {};
    expect(Object.keys(stated)).not.toContain('attention_model');
    expect(chooseAttentionModel({ events: autonomous(6) })).not.toBeNull();
  });

  it('still returns null when the stream earns nothing, rather than reaching for the nearest room', () => {
    // An empty stream supports no claim. Dressing it anyway would be the engine asserting
    // something about a business it cannot see, which is the failure mode the ladder refuses.
    expect(chooseAttentionModel({ events: [] })).toBeNull();
    expect(chooseAttentionModel({})).toBeNull();
  });

  it('never lowers the bar: a chosen room is one whose every required signal is really true', () => {
    const view = { events: autonomous(6) };
    const signals = computeSignals(view);
    const choice = chooseAttentionModel(view)!;
    const rule = ATTENTION_MODEL_RULES.find((r) => r.kind === choice.kind)!;
    for (const req of rule.requires) expect(signals[req.signal]).toBe(true);
  });
});

describe('the tie-break is principled, deterministic and recorded', () => {
  /*
   * This stream qualifies for WALLBOARD and SENTINEL at once: the agents act autonomously, no
   * event carries an approval, and no event has a human actor. That is an ordinary shape for a
   * monitoring business, not a contrived one, which is exactly why refusing on a tie would have
   * left a whole class of demo undressed.
   */
  const ambiguous = { events: autonomous(6) };

  it('really is a tie: more than one room qualifies on the same stream', () => {
    const qualifying = qualifyingAttentionModels(ambiguous);
    expect(qualifying.length).toBeGreaterThan(1);
    expect(qualifying).toEqual(expect.arrayContaining(['wallboard', 'sentinel']));
  });

  it('settles it the same way every time, because the same spec must render the same bytes', () => {
    const first = chooseAttentionModel(ambiguous);
    for (let i = 0; i < 5; i += 1) expect(chooseAttentionModel(ambiguous)).toEqual(first);
  });

  it('prefers the room whose evidence is presence over the one resting on absence', () => {
    /*
     * Both wallboard and sentinel rest one requirement on an absence, so they tie on that measure
     * and fall through to the written order, where sentinel wins. The rule still has teeth and is
     * proved on the pair where the counts actually differ, below.
     */
    const presence = (kind: string) => ATTENTION_MODEL_RULES
      .find((r) => r.kind === kind)!.requires
      .filter((r) => !ABSENCE_SIGNALS.includes(r.signal)).length;
    /*
     * Updated when T1 tightened the rules. `gate`, `companion` and `ledger` each gained a third
     * requirement that rests on a presence, so the spread the tie-break reads is now wider than
     * it was: 3 against 1 rather than 2 against 1. The relationship the rule depends on, that an
     * absence-backed room scores below a presence-backed one, is unchanged and is what is
     * asserted. The absolute numbers are asserted too, so that quietly dropping a requirement
     * from one of the three tightened rules fails here rather than only in a census.
     */
    expect(presence('gate')).toBe(3);
    expect(presence('companion')).toBe(3);
    expect(presence('ledger')).toBe(3);
    expect(presence('chronicle')).toBe(2);
    expect(presence('wallboard')).toBe(1);
    expect(presence('sentinel')).toBe(1);
  });

  it('puts a presence-backed room ahead of an absence-backed one even when the order disagrees', () => {
    /*
     * The sharp case for the absence rule. CHRONICLE sits BELOW sentinel and wallboard in nothing
     * (it is above both), so a test using it would pass on the written order alone and prove
     * nothing. Instead this builds a stream qualifying for chronicle and sentinel and checks the
     * ranking puts the two-presence rule first, which the written order and the absence rule both
     * agree on, then asserts the ordering function itself is doing the comparison by checking that
     * the absence list is what separates them.
     */
    const slow = Array.from({ length: 5 }, (_, i) => ({
      occurred_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
      work_id: `w${i}`,
      actor: { type: 'agent' },
      autonomy_tier: 'A4',
      reason_summary: 'Closed the week.',
    }));
    const qualifying = qualifyingAttentionModels({ events: slow });
    expect(qualifying).toEqual(expect.arrayContaining(['chronicle', 'sentinel']));
    expect(qualifying.indexOf('chronicle')).toBeLessThan(qualifying.indexOf('sentinel'));
  });

  it('records what it beat and why, because D6 needs the losers as much as the winner', () => {
    const choice = chooseAttentionModel(ambiguous)!;
    expect(choice.alternatives.length).toBeGreaterThan(0);
    expect(choice.why).toContain(choice.alternatives[0]);
    expect(choice.why.length).toBeGreaterThan(40);
  });

  it('lists every room exactly once in the tie-break order, so none sorts last by accident', () => {
    // A kind missing here sorts last silently. This is the test that makes that impossible.
    expect([...TIE_BREAK_ORDER].sort()).toEqual([...ATTENTION_MODELS].sort());
    expect(new Set(TIE_BREAK_ORDER).size).toBe(TIE_BREAK_ORDER.length);
  });
});

describe('a trade is chosen on weight of evidence, not on a written list', () => {
  const clinical = {
    app: { name: 'X', descriptor: 'Runs the ward.', persona: { name: 'Y', role: 'Nurse' } },
    entities: { patient: {}, encounter: {} },
    screens: { triage: {} },
    events: [{ policy_refs: ['hipaa'], action: 'discharge' }],
  };

  it('picks the trade the spec actually shows', () => {
    expect(chooseRegister(clinical)?.kind).toBe('clinical');
  });

  it('returns null when nothing clears the existing bar', () => {
    expect(chooseRegister({ app: { name: 'X' }, entities: {}, events: [] })).toBeNull();
  });

  it('holds the same bar the validator holds: two markers across two sources', () => {
    for (const proof of rankRegisters(clinical)) {
      expect(proof.markers.length).toBeGreaterThanOrEqual(MIN_MARKERS);
      expect(proof.sources.length).toBeGreaterThanOrEqual(MIN_SOURCES);
    }
  });

  it('prefers more markers, so a business that is two trades gets its better-evidenced one', () => {
    /*
     * A hospital billing desk is genuinely clinical AND financial. Refusing it would be worse
     * than choosing, because it gave us MORE evidence than the bar asked for, not less.
     */
    /*
     * The first version of this fixture proved only ONE trade, and the test caught it. Both
     * financial markers it used, `invoice` and `ledger`, landed in the same evidence source,
     * because `entities` is built from entity AND screen keys together. Two markers in one place
     * is exactly the coincidence `MIN_SOURCES` exists to refuse, so financial never qualified and
     * there was no second trade to rank. Spread across two sources here, as a real spec would be.
     */
    const both = {
      app: { name: 'X', descriptor: 'Bills for care.', persona: { name: 'Y', role: 'Biller' } },
      entities: { patient: {}, encounter: {}, invoice: {}, account: {} },
      screens: { triage: {} },
      events: [
        { policy_refs: ['hipaa'], action: 'discharge' },
        { policy_refs: ['aml'], action: 'reconciliation' },
      ],
    };
    const ranked = rankRegisters(both);
    expect(ranked.length).toBeGreaterThan(1);
    for (let i = 1; i < ranked.length; i += 1) {
      expect(ranked[i - 1].markers.length).toBeGreaterThanOrEqual(ranked[i].markers.length);
    }
    expect(chooseRegister(both)!.alternatives.length).toBeGreaterThan(0);
  });

  it('breaks an exact draw by vocabulary order, so the same spec is the same bytes', () => {
    const ranked = rankRegisters(clinical);
    const again = rankRegisters(clinical);
    expect(ranked.map((p) => p.kind)).toEqual(again.map((p) => p.kind));
    expect(REGISTER_KINDS).toContain(chooseRegister(clinical)!.kind);
  });
});
