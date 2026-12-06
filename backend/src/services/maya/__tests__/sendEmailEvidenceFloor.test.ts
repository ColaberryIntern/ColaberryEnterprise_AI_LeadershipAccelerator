import {
  describeStanding,
  evaluateStanding,
  readSendEmailEvidence,
  DECIDED_STATUSES,
  REJECTION_STATUSES,
  SEND_EMAIL_EVIDENCE_FLOOR,
  type SendEmailEvidenceDeps,
} from '../sendEmailEvidenceFloor';
import type { MayaOutboundStatus } from '../../../models/MayaOutboundApproval';

/**
 * THE EVIDENCE FLOOR ON PROMOTING `sendEmail` TO LIVE.
 *
 * Ali set it on 2026-12-06: 20 decisions, at least 5 of them rejections. The number is his and
 * these tests pin it, so a later edit to the constant is a visible decision rather than a drift.
 *
 * The counting trap is the point of most of this file. On the day the floor was set the queue
 * held 802 `withdrawn` rows from two bulk withdrawals. Any count of "rows that are no longer
 * pending" would have cleared a twenty-decision floor forty times over on one bulk click, which
 * is the exact opposite of the evidence the floor exists to require.
 */

describe('the floor itself', () => {
  it('is 20 decisions and 5 rejections, as Ali set it on 2026-12-06', () => {
    // If this fails, somebody changed the number. That is allowed - it is his number - but it
    // must be a deliberate edit with a pull request, not a side effect of another change.
    expect(SEND_EMAIL_EVIDENCE_FLOOR).toEqual({ decisions: 20, rejections: 5 });
  });

  it('is frozen, so no caller can lower it at runtime', () => {
    expect(Object.isFrozen(SEND_EMAIL_EVIDENCE_FLOOR)).toBe(true);
  });
});

describe('evaluateStanding', () => {
  it('is not met at the standing on the day it was set (9 decisions, 2 rejections)', () => {
    const s = evaluateStanding({ decisions: 9, rejections: 2 });
    expect(s.meetsFloor).toBe(false);
    expect(s.decisionsShort).toBe(11);
    expect(s.rejectionsShort).toBe(3);
  });

  it('is met exactly on the boundary', () => {
    expect(evaluateStanding({ decisions: 20, rejections: 5 }).meetsFloor).toBe(true);
  });

  it('is NOT met one decision short', () => {
    expect(evaluateStanding({ decisions: 19, rejections: 5 }).meetsFloor).toBe(false);
  });

  it('is NOT met one rejection short, however many decisions', () => {
    // THE HALF THAT MATTERS MOST. A thousand approvals and four rejections proves the queue
    // delivers; it does not prove review is catching anything. An `||` in `meetsFloor` would
    // pass this, which is why the test exists rather than only the boundary one above.
    const s = evaluateStanding({ decisions: 1000, rejections: 4 });
    expect(s.meetsFloor).toBe(false);
    expect(s.decisionsShort).toBe(0);
    expect(s.rejectionsShort).toBe(1);
  });

  it('is met above the boundary and never reports a negative shortfall', () => {
    const s = evaluateStanding({ decisions: 50, rejections: 20 });
    expect(s.meetsFloor).toBe(true);
    expect(s.decisionsShort).toBe(0);
    expect(s.rejectionsShort).toBe(0);
  });

  it('treats a nonsense count as zero rather than as evidence', () => {
    // Fails CLOSED. A negative or fractional count means something upstream is wrong, and the
    // safe reading of "I cannot tell" is "not met".
    expect(evaluateStanding({ decisions: -5, rejections: -1 })).toMatchObject({
      decisions: 0, rejections: 0, meetsFloor: false,
    });
    expect(evaluateStanding({ decisions: 19.9, rejections: 4.9 }).meetsFloor).toBe(false);
  });

  it('carries the floor it judged against, so a reader never has to assume it', () => {
    expect(evaluateStanding({ decisions: 1, rejections: 0 }).floor).toBe(SEND_EMAIL_EVIDENCE_FLOOR);
  });

  it('honours an injected floor, which is how the boundary tests stay readable', () => {
    const s = evaluateStanding({ decisions: 2, rejections: 1 }, { decisions: 2, rejections: 1 });
    expect(s.meetsFloor).toBe(true);
  });
});

describe('WHAT COUNTS: the bulk-withdrawal trap', () => {
  function counter(): { deps: SendEmailEvidenceDeps; asked: MayaOutboundStatus[][] } {
    const asked: MayaOutboundStatus[][] = [];
    return {
      asked,
      deps: {
        countDecided: async (statuses) => {
          asked.push([...statuses]);
          return statuses.includes('sent') ? 9 : 2;
        },
      },
    };
  }

  it('asks only for sent and rejected, never withdrawn or expired', async () => {
    const { deps, asked } = counter();

    await readSendEmailEvidence(deps);

    const everyStatusAsked = asked.flat();
    // 802 withdrawn rows existed when this was written. Counting them would have cleared the
    // floor forty times over on one bulk click.
    expect(everyStatusAsked).not.toContain('withdrawn');
    // Nobody decided an expired row; the clock ran out.
    expect(everyStatusAsked).not.toContain('expired');
    expect(everyStatusAsked).not.toContain('pending_approval');
    expect(everyStatusAsked).not.toContain('sending');
  });

  it('CONTROL: it really does ask for the two that count', async () => {
    // Without this, the assertions above would pass just as well against a reader that had
    // stopped querying altogether.
    const { deps, asked } = counter();

    await readSendEmailEvidence(deps);

    expect(asked).toHaveLength(2);
    expect(asked[0]).toEqual(['sent', 'rejected']);
    expect(asked[1]).toEqual(['rejected']);
  });

  it('the exported status lists say the same thing and are frozen', () => {
    expect(DECIDED_STATUSES).toEqual(['sent', 'rejected']);
    expect(REJECTION_STATUSES).toEqual(['rejected']);
    expect(Object.isFrozen(DECIDED_STATUSES)).toBe(true);
    expect(Object.isFrozen(REJECTION_STATUSES)).toBe(true);
  });

  it('reads the two counts into the standing', async () => {
    const { deps } = counter();

    const s = await readSendEmailEvidence(deps);

    expect(s).toMatchObject({ decisions: 9, rejections: 2, meetsFloor: false });
  });
});

describe('describeStanding', () => {
  it('names both counts, both shortfalls, and what does not count', () => {
    const text = describeStanding(evaluateStanding({ decisions: 9, rejections: 2 }));
    expect(text).toContain('9 of 20 decisions');
    expect(text).toContain('2 of 5 rejections');
    expect(text).toContain('11 more decision');
    expect(text).toContain('3 more rejection');
    // The sentence has to say what does NOT count, or the first response to a refusal is to go
    // looking for the 802 rows that obviously exist and conclude the gate is broken.
    expect(text).toContain('bulk withdrawals');
  });

  it('names only the half that is short', () => {
    const text = describeStanding(evaluateStanding({ decisions: 40, rejections: 1 }));
    expect(text).toContain('4 more rejection');
    expect(text).not.toContain('more decision');
  });

  it('says the floor is met WITHOUT saying promotion is approved', () => {
    // A met floor is one prerequisite of several. A sentence that reads as permission is how a
    // capability gets promoted with R1 still undecided and the execution flag still unset.
    const text = describeStanding(evaluateStanding({ decisions: 20, rejections: 5 }));
    expect(text).toContain('met');
    expect(text).toContain('not automatic');
    expect(text).toContain('MAYA_PROMOTION_CHECKLIST');
  });
});
