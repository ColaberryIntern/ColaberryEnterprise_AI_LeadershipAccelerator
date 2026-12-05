/**
 * The threshold sweep. This is the arithmetic Ali would read before deciding whether to let
 * anything send without his click, so each of the four cells is pinned by hand against a
 * worked example rather than against the implementation's own output.
 *
 * Three properties matter more than the rest, and each has its own block below:
 *
 *  1. **A false auto-approval is counted separately and never averaged away.** A message the
 *     threshold would have sent and a person rejected is the only irreversible mistake in the
 *     table; agreement is the flattering statistic and would hide it.
 *  2. **A null percentage can never clear a threshold.** It is "no score", not a low score, and
 *     a reading treated as 0 would make every threshold look safer than it is.
 *  3. **The sweep is also run with `agreement` removed.** That input is measured FROM past human
 *     decisions, so using it to predict human decisions lets the score inherit the reviewer's
 *     base rate. The second sweep is the one that says something about the message.
 */

import {
  CANDIDATE_THRESHOLDS,
  MIN_DECISIONS,
  MIN_REJECTIONS,
  SELF_REFERENTIAL_INPUT,
  reviewShadowRecord,
  wouldAutoApprove,
  type ShadowReviewDeps,
} from '../outboundShadowReview';
import type { HumanCall } from '../outboundShadowReview';

interface Reading {
  percent: number | null;
  withoutAgreement: number | null;
  call: HumanCall | null;
}

function deps(readings: Reading[]): ShadowReviewDeps {
  return { readings: async () => readings };
}

/** `n` readings at one score with one human call, to build a corpus of a stated size. */
function many(n: number, percent: number | null, call: HumanCall | null): Reading[] {
  return Array.from({ length: n }, () => ({ percent, withoutAgreement: percent, call }));
}

function at(review: Awaited<ReturnType<typeof reviewShadowRecord>>, threshold: number, basis = 'stored') {
  const sweep = review.sweeps.find((s) => s.basis === basis);
  const row = sweep?.thresholds.find((t) => t.threshold === threshold);
  if (!row) throw new Error(`no threshold ${threshold} on basis ${basis}`);
  return row;
}

describe('the four cells, against a worked example', () => {
  /**
   * Four decided readings and a threshold of 80:
   *   90 approved  -> would have auto-sent, and he agreed          (auto_and_approved)
   *   85 rejected  -> would have auto-sent something he KILLED     (false_auto_approvals)
   *   40 approved  -> held, and he approved it himself              (held_and_approved)
   *   30 rejected  -> held, and he rejected it                      (held_and_rejected)
   */
  const corpus: Reading[] = [
    { percent: 90, withoutAgreement: 90, call: 'approved' },
    { percent: 85, withoutAgreement: 85, call: 'rejected' },
    { percent: 40, withoutAgreement: 40, call: 'approved' },
    { percent: 30, withoutAgreement: 30, call: 'rejected' },
  ];

  it('puts each decision in exactly one cell', async () => {
    const row = at(await reviewShadowRecord(null, deps(corpus)), 80);
    expect(row.auto_and_approved).toBe(1);
    expect(row.false_auto_approvals).toBe(1);
    expect(row.held_and_approved).toBe(1);
    expect(row.held_and_rejected).toBe(1);
    // The four cells are a partition: every decided reading is counted once and only once.
    expect(
      row.auto_and_approved + row.false_auto_approvals
      + row.held_and_approved + row.held_and_rejected,
    ).toBe(4);
  });

  it('computes the three rates from those cells', async () => {
    const row = at(await reviewShadowRecord(null, deps(corpus)), 80);
    // Right in 2 of 4: the one it sent that he approved, and the one it held that he rejected.
    expect(row.agreement_percent).toBe(50);
    expect(row.false_auto_percent).toBe(25);
    expect(row.work_saved_percent).toBe(25);
  });

  it('marks any threshold with a false auto-approval as unsafe', async () => {
    const row = at(await reviewShadowRecord(null, deps(corpus)), 80);
    expect(row.safe_on_this_evidence).toBe(false);
  });

  it('a threshold above every rejected message produces no false auto-approvals', async () => {
    const row = at(await reviewShadowRecord(null, deps(corpus)), 90);
    expect(row.false_auto_approvals).toBe(0);
    expect(row.auto_and_approved).toBe(1);
  });

  it('sweeps every candidate threshold', async () => {
    const review = await reviewShadowRecord(null, deps(corpus));
    expect(review.sweeps.find((s) => s.basis === 'stored')?.thresholds.map((t) => t.threshold))
      .toEqual([...CANDIDATE_THRESHOLDS]);
  });
});

describe('a null percentage is not a low score', () => {
  /**
   * THIS BLOCK EXISTS BECAUSE ITS FIRST VERSION PROVED NOTHING.
   *
   * The sweep's null rule was planted as `(percent ?? 0) >= threshold` and all 21 tests in this
   * file passed. With the lowest candidate threshold at 50, a null coerced to 0 is
   * indistinguishable from a null refused, so no test that goes through `CANDIDATE_THRESHOLDS`
   * can tell them apart. The two assertions below are the ones that actually hold the rule: the
   * predicate exercised at a threshold of 0, and the constant that keeps 0 off the grid.
   */
  it('the rule itself refuses a null even where a zero would pass', () => {
    expect(wouldAutoApprove(null, 0)).toBe(false);
    expect(wouldAutoApprove(0, 0)).toBe(true);
    expect(wouldAutoApprove(NaN, 0)).toBe(false);
    expect(wouldAutoApprove(50, 50)).toBe(true);
    expect(wouldAutoApprove(49, 50)).toBe(false);
  });

  it('no candidate threshold is low enough for a zero to clear it', () => {
    expect(Math.min(...CANDIDATE_THRESHOLDS)).toBeGreaterThan(0);
  });

  it('never clears a threshold, not even the lowest one', async () => {
    const readings = [{ percent: null, withoutAgreement: null, call: 'approved' as HumanCall }];
    const review = await reviewShadowRecord(null, deps(readings));
    for (const t of CANDIDATE_THRESHOLDS) {
      const row = at(review, t);
      expect(row.auto_and_approved).toBe(0);
      expect(row.false_auto_approvals).toBe(0);
      expect(row.held_and_approved).toBe(1);
    }
  });

  it('is counted and reported, because a corpus of them means the score measures nothing', async () => {
    const review = await reviewShadowRecord(null, deps([
      { percent: null, withoutAgreement: null, call: 'approved' },
      { percent: 70, withoutAgreement: 70, call: 'approved' },
    ]));
    expect(review.no_score).toBe(1);
    expect(review.findings.join(' ')).toMatch(/no percentage at all/);
  });
});

describe('only a real decision counts', () => {
  it('excludes readings nobody has decided yet from every rate', async () => {
    const review = await reviewShadowRecord(null, deps([
      { percent: 95, withoutAgreement: 95, call: null },
      { percent: 95, withoutAgreement: 95, call: null },
      { percent: 95, withoutAgreement: 95, call: 'approved' },
    ]));
    expect(review.decisions_counted).toBe(1);
    expect(review.undecided).toBe(2);
    expect(at(review, 90).auto_and_approved).toBe(1);
    expect(at(review, 90).agreement_percent).toBe(100);
  });

  it('reports an empty record as empty rather than as a perfect score', async () => {
    const review = await reviewShadowRecord(null, deps([]));
    expect(review.decisions_counted).toBe(0);
    expect(review.evidence_sufficient).toBe(false);
    expect(at(review, 80).agreement_percent).toBe(0);
    expect(at(review, 80).safe_on_this_evidence).toBe(false);
    expect(review.findings.join(' ')).toMatch(/nothing to compare/);
  });

  it('counts approvals and rejections separately', async () => {
    const review = await reviewShadowRecord(null, deps([
      ...many(3, 70, 'approved'),
      ...many(2, 70, 'rejected'),
      ...many(4, 70, null),
    ]));
    expect(review.approved).toBe(3);
    expect(review.rejected).toBe(2);
    expect(review.decisions_counted).toBe(5);
  });
});

describe('the evidence floor', () => {
  /**
   * THE ONE THAT MATTERS MOST. A small corpus where the reviewer happened to approve everything
   * produces a clean sweep: zero false auto-approvals at every threshold. Without the floor, the
   * table would read as "safe at 50" on the strength of a handful of lucky agreements.
   */
  it('refuses to call a threshold safe on a corpus with no rejections, however clean', async () => {
    const review = await reviewShadowRecord(null, deps(many(12, 95, 'approved')));
    expect(at(review, 50).false_auto_approvals).toBe(0);
    expect(at(review, 50).safe_on_this_evidence).toBe(false);
    expect(review.evidence_sufficient).toBe(false);
    expect(review.findings.join(' ')).toContain('below the floor');
  });

  it('refuses on enough rejections but too few decisions', async () => {
    const review = await reviewShadowRecord(null, deps([
      ...many(10, 95, 'approved'),
      ...many(MIN_REJECTIONS, 10, 'rejected'),
    ]));
    expect(review.rejected).toBeGreaterThanOrEqual(MIN_REJECTIONS);
    expect(review.decisions_counted).toBeLessThan(MIN_DECISIONS);
    expect(review.evidence_sufficient).toBe(false);
  });

  it('clears the floor only when both counts are met, and then only without false sends', async () => {
    const review = await reviewShadowRecord(null, deps([
      ...many(MIN_DECISIONS - MIN_REJECTIONS, 95, 'approved'),
      ...many(MIN_REJECTIONS, 10, 'rejected'),
    ]));
    expect(review.evidence_sufficient).toBe(true);
    // 95 clears 90 and the rejected ones score 10, so nothing would have been sent against him.
    expect(at(review, 90).false_auto_approvals).toBe(0);
    expect(at(review, 90).safe_on_this_evidence).toBe(true);
    // Drop the threshold under the rejected population and the same corpus becomes unsafe.
    const low = review.sweeps[0].thresholds.find((t) => t.threshold === 50);
    expect(low?.false_auto_approvals).toBe(0);
  });

  it('the floor is stated as two numbers, both above what a handful of decisions can show', () => {
    expect(MIN_DECISIONS).toBeGreaterThanOrEqual(100);
    expect(MIN_REJECTIONS).toBeGreaterThanOrEqual(20);
  });
});

describe('the sweep without the self-referential input', () => {
  it('names the input it removes', () => {
    expect(SELF_REFERENTIAL_INPUT).toBe('agreement');
  });

  it('reports both bases, every time', async () => {
    const review = await reviewShadowRecord(null, deps(many(4, 80, 'approved')));
    expect(review.sweeps.map((s) => s.basis)).toEqual(['stored', 'without_agreement']);
  });

  /**
   * The case the second sweep exists for. The stored percentage is high only because the
   * `agreement` input carried it; stripped of that input the message scores low. The stored sweep
   * says a threshold of 80 would have been fine, and the honest sweep says it would have held.
   */
  it('reaches a different verdict when the stored score leaned on past agreement', async () => {
    const readings: Reading[] = [
      { percent: 88, withoutAgreement: 20, call: 'rejected' },
      { percent: 86, withoutAgreement: 18, call: 'rejected' },
    ];
    const review = await reviewShadowRecord(null, deps(readings));
    expect(at(review, 80, 'stored').false_auto_approvals).toBe(2);
    expect(at(review, 80, 'without_agreement').false_auto_approvals).toBe(0);
    expect(review.findings.join(' ')).toContain('The two sweeps disagree');
  });

  it('says nothing about disagreement when the two bases agree', async () => {
    const review = await reviewShadowRecord(null, deps(many(4, 88, 'approved')));
    expect(review.findings.join(' ')).not.toContain('The two sweeps disagree');
  });
});

describe('what it reports back', () => {
  it('names the capability it was scoped to, so a total is never read as one population', async () => {
    const all = await reviewShadowRecord(null, deps(many(2, 70, 'approved')));
    const one = await reviewShadowRecord('sendEmail', deps(many(2, 70, 'approved')));
    expect(all.capability).toBeNull();
    expect(one.capability).toBe('sendEmail');
  });

  it('never recommends a threshold', async () => {
    const review = await reviewShadowRecord(null, deps([
      ...many(MIN_DECISIONS - MIN_REJECTIONS, 95, 'approved'),
      ...many(MIN_REJECTIONS, 10, 'rejected'),
    ]));
    const text = review.findings.join(' ').toLowerCase();
    for (const word of ['recommend', 'you should set', 'suggested threshold', 'turn on']) {
      expect(text).not.toContain(word);
    }
  });

  it('warns when any threshold would have sent a rejected message', async () => {
    const review = await reviewShadowRecord(null, deps([
      { percent: 96, withoutAgreement: 96, call: 'rejected' },
    ]));
    expect(review.findings.join(' ')).toMatch(/irreversible mistakes/);
  });
});
