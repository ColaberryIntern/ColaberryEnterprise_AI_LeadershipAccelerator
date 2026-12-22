import { Op } from 'sequelize';
// TYPE ONLY, and the spelling is load-bearing.
//
// A `models/<Name>` VALUE import runs that file's module body, which calls `.init()` against the
// shared Sequelize instance. Importing this module anywhere - for the constant alone - would then
// drag model initialisation in with it, which is the coupling
// `growthJourneyLaunchReadiness.ts` warns about at length. A type import is erased at compile
// time and loads nothing. The model itself is required lazily, inside `defaultDeps`, at the one
// moment a count is actually taken.
import type { MayaOutboundStatus } from '../../models/MayaOutboundApproval';

/**
 * THE EVIDENCE FLOOR ON PROMOTING `sendEmail` TO LIVE.
 *
 * `sendEmail` is the one capability whose action leaves the platform and cannot be withdrawn.
 * It sits in `review`: Maya composes, the message queues, and it goes out when a named person
 * decides that exact message. Moving it to `live` removes the person from that sentence.
 *
 * -- THE NUMBER, AND WHOSE IT IS --
 *
 * Ali set it on 2026-12-06: **20 decisions, of which at least 5 rejections.** He chose it over
 * a 100/20 floor that had been floated, on the measured ground that at roughly three messages
 * reaching the queue per day a hundred decisions is a month of his attention to learn what the
 * first twenty already show. Every defect found in this workstream - the colon subject, the
 * fabricated curriculum position, the subject verdict that was computed and discarded - surfaced
 * inside the first nine decisions.
 *
 * Standing when he set it: 9 decisions, 2 rejections.
 *
 * This constant is the floor. Changing it is a change to this line with a pull request behind
 * it, which is the audit trail. There is deliberately no override parameter: an override on an
 * irreversible action is the thing that gets passed in a hurry, and "NOTHING SENDS" is the
 * standing rule this gate is the exit from.
 *
 * -- WHY TWO NUMBERS AND NOT ONE --
 *
 * A floor of decisions alone is satisfied by approving twenty in a row. That proves the queue
 * works and the plumbing delivers; it does not prove review is CATCHING anything, which is the
 * only thing the floor exists to establish. The rejection half is what makes the evidence
 * evidence: it says a person looked at these messages closely enough to turn some of them down.
 *
 * -- THE COUNTING TRAP, WHICH IS THE WHOLE REASON THIS IS A MODULE AND NOT A COMPARISON --
 *
 * `maya_outbound_approvals` held **802 `withdrawn` rows** on 2026-12-06, from two bulk
 * withdrawals on 4 and 5 December. A count of "rows that left `pending_approval`" would
 * therefore have cleared a twenty-decision floor forty times over on the strength of one bulk
 * click - the exact opposite of what the floor is measuring. `expired` is the same mistake with
 * a clock instead of a click: nobody decided an expired row, it ran out.
 *
 * So only `sent` and `rejected` count, and only with `decided_at` set. Both conditions, not
 * either: the status says what happened to the message and `decided_at` says a person is the
 * reason. A future code path that sets a status without a decision cannot inflate this.
 */

export interface EvidenceFloor {
  /** Messages a person decided, one at a time. */
  readonly decisions: number;
  /** How many of those decisions must have been refusals. */
  readonly rejections: number;
}

/** Ali, 2026-12-06. See the header for the reasoning and for what it replaced. */
export const SEND_EMAIL_EVIDENCE_FLOOR: EvidenceFloor = Object.freeze({ decisions: 20, rejections: 5 });

/**
 * A person decided one message and it resolved. `withdrawn` and `expired` are deliberately
 * absent; see the counting trap in the header. `pending_approval` and `sending` are not
 * decisions yet, and `approved` is a transient on the way to `sent`.
 */
export const DECIDED_STATUSES: readonly MayaOutboundStatus[] = Object.freeze(['sent', 'rejected']);

/** The refusal half of the floor. */
export const REJECTION_STATUSES: readonly MayaOutboundStatus[] = Object.freeze(['rejected']);

export interface EvidenceStanding {
  decisions: number;
  rejections: number;
  /** How many more are needed. Zero once the floor is met; never negative. */
  decisionsShort: number;
  rejectionsShort: number;
  meetsFloor: boolean;
  floor: EvidenceFloor;
}

/**
 * Pure. Given the two counts, where do we stand against the floor?
 *
 * Separated from the reading so the arithmetic is testable without a database and so a test
 * cannot accidentally prove the floor is met by stubbing the query to return whatever it wants.
 */
export function evaluateStanding(
  counts: { decisions: number; rejections: number },
  floor: EvidenceFloor = SEND_EMAIL_EVIDENCE_FLOOR,
): EvidenceStanding {
  const decisions = Math.max(0, Math.trunc(counts.decisions));
  const rejections = Math.max(0, Math.trunc(counts.rejections));
  const decisionsShort = Math.max(0, floor.decisions - decisions);
  const rejectionsShort = Math.max(0, floor.rejections - rejections);
  return {
    decisions,
    rejections,
    decisionsShort,
    rejectionsShort,
    // BOTH halves. An `||` here would let twenty straight approvals clear a floor whose whole
    // point is that somebody turned messages down.
    meetsFloor: decisionsShort === 0 && rejectionsShort === 0,
    floor,
  };
}

/**
 * The sentence a person reads when the gate refuses, or when they ask where they stand.
 *
 * It names both counts and both shortfalls, because "the evidence floor is not met" sends
 * somebody to read this file to find out which half is short and by how much.
 */
export function describeStanding(s: EvidenceStanding): string {
  const have = `${s.decisions} of ${s.floor.decisions} decisions and `
    + `${s.rejections} of ${s.floor.rejections} rejections`;
  if (s.meetsFloor) {
    return `The evidence floor is met: ${have}. Promotion is not automatic - the other `
      + 'prerequisites in docs/maya/MAYA_PROMOTION_CHECKLIST.md still stand.';
  }
  const needs: string[] = [];
  if (s.decisionsShort > 0) needs.push(`${s.decisionsShort} more decision(s)`);
  if (s.rejectionsShort > 0) needs.push(`${s.rejectionsShort} more rejection(s)`);
  return `The evidence floor is not met yet: ${have}. Still needed: ${needs.join(' and ')}. `
    + 'Only messages a person decided one at a time count; bulk withdrawals and expiries do not.';
}

export interface SendEmailEvidenceDeps {
  /** Messages in these statuses that carry a `decided_at`. */
  countDecided: (statuses: readonly MayaOutboundStatus[]) => Promise<number>;
}

function defaultDeps(): SendEmailEvidenceDeps {
  return {
    countDecided: async (statuses) => {
      // Required HERE, not at module load. See the note on the type-only import above.
      const { default: MayaOutboundApproval } = await import('../../models/MayaOutboundApproval');
      return MayaOutboundApproval.count({
        where: {
          status: { [Op.in]: statuses as MayaOutboundStatus[] },
          // `[Op.not]: null` renders `IS NOT NULL`. `[Op.ne]: null` is the one that has produced
          // `!= NULL` - always false - in other dialects, so it is not used here.
          decided_at: { [Op.not]: null },
          // A `setting:` decider is a standing setting, not a person reading one message: Maya's
          // auto-reply and, since 2026-12-21, Explorer auto-approval. Neither may count toward the
          // floor, or the machine could approve its way past the gate that unlocks it.
          decided_by: { [Op.notLike]: 'setting:%' },
        },
      });
    },
  };
}

/** Where the queue stands against the floor, right now. Read-only; it writes nothing. */
export async function readSendEmailEvidence(
  deps: SendEmailEvidenceDeps = defaultDeps(),
): Promise<EvidenceStanding> {
  const [decisions, rejections] = await Promise.all([
    deps.countDecided(DECIDED_STATUSES),
    deps.countDecided(REJECTION_STATUSES),
  ]);
  return evaluateStanding({ decisions, rejections });
}
