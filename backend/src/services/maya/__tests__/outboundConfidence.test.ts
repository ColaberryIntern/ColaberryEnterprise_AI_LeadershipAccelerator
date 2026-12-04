import { composeConfidence, type ConfidenceDeps } from '../outboundConfidence';
import type { ExplorerDecisionContext } from '../../explorerGrowth/drafts/explorerDecisionContext';

/**
 * The composed confidence percentage.
 *
 * Ali chose "composed score, inputs shown" over a single opaque number, so what is tested here is
 * mostly the HONESTY of the composition rather than the arithmetic: that an absent input is not a
 * zero, that a thin score says it is thin, and that the number reads LOW for the messages
 * actually in the queue today rather than being tuned to look reassuring.
 */
const deps = (approved: number, rejected: number): ConfidenceDeps => ({
  agreement: async () => ({ approved, rejected }),
});

const row = { capability: 'sendEmail' };

function decision(over: Partial<ExplorerDecisionContext> = {}): ExplorerDecisionContext {
  return {
    decision_id: 'd1',
    decision_date: '2026-12-04',
    mode: 'live',
    primary_state: 'exploring',
    overlays: [],
    e_score: 60,
    i_score: 40,
    f_score: 20,
    selected_action: 'send_email',
    reason: 'because',
    candidates: [
      { action_type: 'send_email', campaign_key: null, priority_tier: 1, intra_tier_score: 90, rationale: [], chosen: true },
      { action_type: 'wait', campaign_key: null, priority_tier: 2, intra_tier_score: 10, rationale: [], chosen: false },
    ],
    suppressed: [],
    assets: [],
    ai_involved: true,
    ai_rationale: null,
    ruleset_version: 'v1',
    executed: true,
    ...over,
  };
}

describe('the score is real, so the low ones below mean something', () => {
  it('CONTROL - strong inputs produce a high percentage', () => {
    // Without this, every "it is low" assertion would pass against a function that always
    // returns a small number.
    return composeConfidence(row, decision(), deps(9, 1)).then((c) => {
      expect(c.percent).toBeGreaterThan(60);
      expect(c.coverage).toBe(100);
    });
  });

  it('reports every input with its weight, measurement and contribution', async () => {
    const c = await composeConfidence(row, decision(), deps(9, 1));
    expect(c.inputs.map((i) => i.key).sort())
      .toEqual(['agreement', 'clarity', 'engagement', 'fit', 'intent']);
    const e = c.inputs.find((i) => i.key === 'engagement');
    expect(e).toMatchObject({ recorded: true, measured: '60 of 100', weight: 30 });
    // Every input says WHY it is in the score, because a weight with no reason is not reviewable.
    expect(c.inputs.every((i) => i.why.length > 10)).toBe(true);
  });
});

describe('what the real production decisions actually score', () => {
  it('a decision like the ones Maya has really sent reads LOW, not comfortable', async () => {
    // Measured on 2026-12-04: every decision behind a queued or sent message had e=0..7, i=0..1,
    // f=0, mode=shadow and ai_involved=false. If a formula change ever makes this read high, the
    // formula has started flattering the system and this test is the thing that should break.
    const c = await composeConfidence(
      row,
      decision({ e_score: 5, i_score: 1, f_score: 0, mode: 'shadow', ai_involved: false }),
      deps(4, 1),
    );
    expect(c.percent).toBeLessThan(40);
    expect(c.caveats.join(' ')).toMatch(/shadow mode/);
    expect(c.caveats.join(' ')).toMatch(/No model took part/);
  });

  it('says so when the agreement sample is too small to predict anything', async () => {
    const c = await composeConfidence(row, decision(), deps(4, 1));
    expect(c.caveats.join(' ')).toMatch(/only 5 decisions/);
  });
});

describe('an absent input is not a zero', () => {
  it('drops an unrecorded axis from the mean instead of scoring it 0', async () => {
    // THE ONE THAT MATTERS. `Number(null)` is 0, so a missing reading scored as zero would assert
    // "no engagement" about somebody we simply have no reading for.
    const withNulls = await composeConfidence(
      row, decision({ e_score: null, i_score: null, f_score: null }), deps(9, 1),
    );
    const asZeros = await composeConfidence(
      row, decision({ e_score: 0, i_score: 0, f_score: 0 }), deps(9, 1),
    );
    expect(withNulls.percent).not.toBe(asZeros.percent);
    expect(withNulls.percent as number).toBeGreaterThan(asZeros.percent as number);
    expect(withNulls.coverage).toBeLessThan(100);
    expect(withNulls.caveats.join(' ')).toMatch(/Not every input was recorded/);
  });

  it('gives NO percentage, rather than 0 per cent, when nothing is recorded', async () => {
    const c = await composeConfidence(
      row,
      decision({ e_score: null, i_score: null, f_score: null, candidates: [] }),
      deps(0, 0),
    );
    expect(c.percent).toBeNull();
    expect(c.coverage).toBe(0);
    expect(c.caveats.join(' ')).toMatch(/no score/);
  });

  it('a message with no Governor decision still scores from what does exist', async () => {
    const c = await composeConfidence(row, null, deps(8, 2));
    expect(c.percent).toBe(80);
    expect(c.coverage).toBe(20);
    expect(c.inputs.filter((i) => i.recorded).map((i) => i.key)).toEqual(['agreement']);
    expect(c.inputs.find((i) => i.key === 'engagement')?.measured).toBe('no Governor decision');
  });
});

describe('how clear the choice was', () => {
  it('scores a whole tier ahead as completely clear', async () => {
    const c = await composeConfidence(row, decision(), deps(9, 1));
    const clarity = c.inputs.find((i) => i.key === 'clarity');
    expect(clarity?.normalized).toBe(1);
    expect(clarity?.measured).toMatch(/whole tier ahead/);
  });

  it('scores two near-identical candidates in the same tier as unclear', async () => {
    const c = await composeConfidence(row, decision({
      candidates: [
        { action_type: 'send_email', campaign_key: null, priority_tier: 1, intra_tier_score: 51, rationale: [], chosen: true },
        { action_type: 'wait', campaign_key: null, priority_tier: 1, intra_tier_score: 49, rationale: [], chosen: false },
      ],
    }), deps(9, 1));
    expect(c.inputs.find((i) => i.key === 'clarity')?.normalized).toBeLessThan(0.1);
  });

  it('treats a single available action as clear, and says that is why', async () => {
    const c = await composeConfidence(row, decision({
      candidates: [
        { action_type: 'send_email', campaign_key: null, priority_tier: 1, intra_tier_score: 5, rationale: [], chosen: true },
      ],
    }), deps(9, 1));
    expect(c.inputs.find((i) => i.key === 'clarity')?.measured).toMatch(/only one action/);
  });
});

describe('the percentage cannot escape 0 to 100', () => {
  it('clamps a score above the assumed scale rather than reporting 140 per cent', async () => {
    // The columns are bare SMALLINT with no constraint, so a future rescale is possible and must
    // not produce a percentage nobody can read.
    const c = await composeConfidence(
      row, decision({ e_score: 900, i_score: 900, f_score: 900 }), deps(10, 0),
    );
    expect(c.percent).toBe(100);
  });

  it('clamps a negative reading to zero rather than dragging the mean below it', async () => {
    const c = await composeConfidence(
      row, decision({ e_score: -50, i_score: 0, f_score: 0, candidates: [] }), deps(0, 10),
    );
    expect(c.percent).toBe(0);
  });
});
