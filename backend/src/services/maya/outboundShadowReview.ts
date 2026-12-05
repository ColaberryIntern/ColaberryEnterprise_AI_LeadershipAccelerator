import { Op } from 'sequelize';
import MayaOutboundApproval from '../../models/MayaOutboundApproval';
import MayaOutboundShadowScore from '../../models/MayaOutboundShadowScore';
import { weightedPercent, type ConfidenceInput } from './outboundConfidence';

/**
 * Read the shadow record: for each candidate threshold, what would the automation have done, and
 * how often would it have been wrong?
 *
 * ## THE QUESTION THIS ANSWERS, AND THE ONE IT DOES NOT
 *
 * It answers: "if `auto_approve_confidence` had been set to 80, which of the decisions Ali
 * actually made would the machine have taken for him, and how many of those would have sent a
 * message he killed?"
 *
 * It does not answer "is 80 the right number". Nothing here recommends a threshold, sets one, or
 * is read by any sending path. `outboundAutomationControls.ts` still reports the slider as
 * `not_built` and `human_approval` as an invariant with no control that turns it off. This module
 * is the evidence that would have to exist before that conversation is worth having, and it is
 * allowed to conclude that the evidence is not there yet.
 *
 * ## THE NUMBER THAT MATTERS IS NOT AGREEMENT, IT IS FALSE AUTO-APPROVALS
 *
 * Agreement is the flattering statistic. With a population where the reviewer approves most
 * messages, a threshold of zero "agrees" with him most of the time, and so does a coin that
 * always says yes. The cost of the two mistakes is not symmetric:
 *
 *  - held something Ali would have approved  ->  he clicks it himself, as he does today
 *  - sent something Ali rejected             ->  a real learner got an email nobody approved
 *
 * The second is the only one that cannot be undone, so `false_auto_approvals` is reported as its
 * own count at every threshold, and a threshold with even one of them is marked unsafe.
 *
 * ## THE SWEEP IS RUN TWICE, AND THE SECOND RUN IS THE HONEST ONE
 *
 * `composeConfidence`'s `agreement` input (weight 20) is measured FROM past human decisions on
 * this capability. Using it to predict human decisions is partly circular: in a population where
 * Ali approves 4 of every 5, that input alone pushes every score toward 80 and the score then
 * "predicts" an approval it inherited from the base rate rather than from anything about this
 * message.
 *
 * So every threshold is also evaluated against a percentage recomposed from the stored inputs
 * with `agreement` removed. Both are reported. If the two disagree, the one without `agreement`
 * is the one that says something about the message.
 *
 * ## READ ONLY
 *
 * Nothing here writes. No row is created, updated or decided, and no message can leave as a
 * result of calling it.
 */

/** The input whose presence makes a sweep partly self-referential. See the header. */
export const SELF_REFERENTIAL_INPUT = 'agreement';

/** The thresholds swept. Coarse on purpose: a 1-point grid over 8 decisions is false precision. */
export const CANDIDATE_THRESHOLDS: ReadonlyArray<number> = [50, 60, 70, 75, 80, 85, 90, 95];

/**
 * The floor below which no threshold can be justified, stated as an ASSUMPTION rather than a
 * finding, because nothing in this repo has ever measured it.
 *
 * The reasoning, so it can be argued with: a threshold is a claim that the score separates the
 * messages Ali approves from the ones he rejects. A corpus with no rejections cannot demonstrate
 * separation at all, however large it is, and a corpus of a handful of each demonstrates it only
 * by luck. `composeConfidence` already calls fewer than 10 decisions "too few to predict much";
 * these are the numbers at which the question becomes worth asking, not the numbers at which the
 * answer becomes yes.
 */
export const MIN_DECISIONS = 100;
export const MIN_REJECTIONS = 20;

/**
 * Would a threshold have fired on this reading?
 *
 * EXTRACTED AND EXPORTED BECAUSE THE NULL RULE WAS OTHERWISE UNTESTABLE. Planted inline as
 * `(percent ?? 0) >= threshold`, this function's mutation passed all 21 tests in its suite, and
 * that is not a gap in the tests: with the lowest candidate threshold at 50, a null coerced to 0
 * behaves identically to a null refused, so no sweep over `CANDIDATE_THRESHOLDS` can tell the two
 * apart. What actually holds the line today is that 0 is not a candidate.
 *
 * That is a fact about a constant, not about this rule, and a future per-capability threshold set
 * or a lower grid would quietly make "no score" mean "lowest possible score". So the rule lives
 * here where it can be exercised at a threshold of 0 directly, and the constant is pinned
 * separately.
 */
export function wouldAutoApprove(percent: number | null, threshold: number): boolean {
  // A null percentage is "no score". `Number(null)` is 0 and `null >= 0` is true, so both of the
  // obvious shorthands assert a measurement nobody took.
  if (percent === null || !Number.isFinite(percent)) return false;
  return percent >= threshold;
}

/** The human decision, reduced to the only two values a threshold could have got right or wrong. */
export type HumanCall = 'approved' | 'rejected';

/** Statuses that mean a named person said yes. `withdrawn` and `expired` are NOT decisions. */
const APPROVED_STATUSES: ReadonlyArray<string> = ['approved', 'sending', 'sent', 'failed'];

export interface ThresholdOutcome {
  threshold: number;
  /** Would have auto-sent, and Ali approved it too. */
  auto_and_approved: number;
  /**
   * WOULD HAVE AUTO-SENT SOMETHING ALI REJECTED. The only irreversible mistake in the table.
   */
  false_auto_approvals: number;
  /** Did not reach the threshold, and Ali approved it. He does that click today anyway. */
  held_and_approved: number;
  /** Did not reach the threshold, and Ali rejected it. The threshold was right to hold. */
  held_and_rejected: number;
  /** Share of decisions the threshold would have got right, 0..100. The flattering one. */
  agreement_percent: number;
  /** Share of decisions it would have sent against the reviewer, 0..100. The one that counts. */
  false_auto_percent: number;
  /** Share of Ali's clicks it would have saved him, 0..100. */
  work_saved_percent: number;
  /** False on any threshold with even one false auto-approval, or with too little evidence. */
  safe_on_this_evidence: boolean;
}

export interface ShadowSweep {
  /** Which percentage this sweep read: the live formula, or the formula minus `agreement`. */
  basis: 'stored' | 'without_agreement';
  thresholds: ThresholdOutcome[];
}

export interface ShadowReview {
  capability: string | null;
  /** Readings joined to a decision a person actually made. The denominator of every rate. */
  decisions_counted: number;
  approved: number;
  rejected: number;
  /**
   * Readings with no percentage at all. They can never clear a threshold, so they would always
   * have waited for a person. Reported because a corpus that is mostly these says the score is
   * not measuring anything yet.
   */
  no_score: number;
  /** Readings taken for messages nobody has decided yet. Not evidence, counted for context. */
  undecided: number;
  sweeps: ShadowSweep[];
  /** Whether the record is large enough for the question to be worth asking at all. */
  evidence_sufficient: boolean;
  /** Plain sentences a person can act on. Never a recommended threshold. */
  findings: string[];
}

interface JoinedReading {
  percent: number | null;
  withoutAgreement: number | null;
  call: HumanCall | null;
}

export interface ShadowReviewDeps {
  readings: (capability: string | null) => Promise<JoinedReading[]>;
}

function callFromStatus(status: string): HumanCall | null {
  if (APPROVED_STATUSES.includes(status)) return 'approved';
  if (status === 'rejected') return 'rejected';
  // pending_approval, withdrawn, expired. Nobody decided, so there is nothing to be right about.
  return null;
}

/**
 * Join every stored reading to the decision that followed it.
 *
 * Two queries and an in-memory join rather than one SQL join, because the readings table is small
 * by construction (one row per queued message) and a raw join would put the shape of two tables
 * into a string this module would then own. The approvals side selects only the two columns the
 * join needs, so no body and no address is read.
 */
async function defaultReadings(capability: string | null): Promise<JoinedReading[]> {
  const scores = await MayaOutboundShadowScore.findAll({
    ...(capability ? { where: { capability } } : {}),
    attributes: ['approval_id', 'percent', 'inputs'],
    order: [['captured_at', 'ASC']],
  });
  if (scores.length === 0) return [];

  const rows = await MayaOutboundApproval.findAll({
    where: { id: { [Op.in]: scores.map((s) => s.approval_id) } },
    attributes: ['id', 'status'],
  });
  const statusById = new Map(rows.map((r) => [r.id, String(r.status)]));

  return scores.map((s) => {
    const inputs = Array.isArray(s.inputs) ? (s.inputs as ConfidenceInput[]) : [];
    return {
      percent: s.percent === null || s.percent === undefined ? null : Number(s.percent),
      withoutAgreement: weightedPercent(inputs, [SELF_REFERENTIAL_INPUT]),
      call: callFromStatus(statusById.get(s.approval_id) ?? ''),
    };
  });
}

function defaultDeps(): ShadowReviewDeps {
  return { readings: defaultReadings };
}

function pct(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 100);
}

function sweep(
  basis: ShadowSweep['basis'],
  decided: ReadonlyArray<{ percent: number | null; call: HumanCall }>,
  sufficient: boolean,
): ShadowSweep {
  const thresholds = CANDIDATE_THRESHOLDS.map((threshold) => {
    let autoApproved = 0;
    let falseAuto = 0;
    let heldApproved = 0;
    let heldRejected = 0;

    for (const d of decided) {
      const wouldAuto = wouldAutoApprove(d.percent, threshold);
      if (wouldAuto && d.call === 'approved') autoApproved += 1;
      else if (wouldAuto) falseAuto += 1;
      else if (d.call === 'approved') heldApproved += 1;
      else heldRejected += 1;
    }

    const total = decided.length;
    return {
      threshold,
      auto_and_approved: autoApproved,
      false_auto_approvals: falseAuto,
      held_and_approved: heldApproved,
      held_and_rejected: heldRejected,
      agreement_percent: pct(autoApproved + heldRejected, total),
      false_auto_percent: pct(falseAuto, total),
      work_saved_percent: pct(autoApproved, total),
      // Two conditions, and the evidence one is not negotiable by a good-looking rate: a
      // threshold measured on too small a corpus is unproven, not safe.
      safe_on_this_evidence: sufficient && falseAuto === 0,
    };
  });
  return { basis, thresholds };
}

function buildFindings(r: Omit<ShadowReview, 'findings'>): string[] {
  const findings: string[] = [];

  if (r.decisions_counted === 0) {
    findings.push(
      'No queued message with a stored reading has been decided yet, so there is nothing to '
      + 'compare. Until a person approves or rejects messages that carry a reading, a threshold '
      + 'has no evidence behind it at all.',
    );
    return findings;
  }

  findings.push(
    `${r.decisions_counted} decided message${r.decisions_counted === 1 ? '' : 's'} carry a `
    + `reading: ${r.approved} approved, ${r.rejected} rejected.`,
  );

  if (!r.evidence_sufficient) {
    findings.push(
      `This is below the floor for asking the question: ${MIN_DECISIONS} decisions and `
      + `${MIN_REJECTIONS} rejections. A corpus this size cannot show the score separates the `
      + 'messages that get approved from the ones that get rejected, so every rate below is '
      + 'descriptive and none of it justifies switching anything on.',
    );
  }

  if (r.no_score > 0) {
    findings.push(
      `${r.no_score} reading${r.no_score === 1 ? ' has' : 's have'} no percentage at all, `
      + 'because nothing behind the message was recorded. Those would always have waited for a '
      + 'person, whatever the threshold.',
    );
  }

  const stored = r.sweeps.find((s) => s.basis === 'stored');
  const without = r.sweeps.find((s) => s.basis === 'without_agreement');
  if (stored && without) {
    const storedSafe = stored.thresholds.filter((t) => t.false_auto_approvals === 0).length;
    const withoutSafe = without.thresholds.filter((t) => t.false_auto_approvals === 0).length;
    if (storedSafe !== withoutSafe) {
      findings.push(
        'The two sweeps disagree about which thresholds avoid sending a rejected message. Read '
        + 'the one without "your past agreement": that input is measured from past human '
        + 'decisions, so including it lets the score inherit the reviewer\'s base rate rather '
        + 'than say anything about this particular message.',
      );
    }
  }

  const worst = r.sweeps
    .flatMap((s) => s.thresholds)
    .reduce((m, t) => Math.max(m, t.false_auto_approvals), 0);
  if (worst > 0) {
    findings.push(
      `At least one threshold would have sent ${worst} message${worst === 1 ? '' : 's'} that a `
      + 'person rejected. Those are the irreversible mistakes; a threshold that produces any of '
      + 'them is not a candidate.',
    );
  }

  return findings;
}

/**
 * Build the review. `capability` null reads every capability together, which is useful for a
 * total and misleading as a basis for a threshold, since one slider governs one capability.
 */
export async function reviewShadowRecord(
  capability: string | null = null, deps: ShadowReviewDeps = defaultDeps(),
): Promise<ShadowReview> {
  const readings = await deps.readings(capability);

  const decidedStored = readings
    .filter((r): r is JoinedReading & { call: HumanCall } => r.call !== null)
    .map((r) => ({ percent: r.percent, call: r.call }));
  const decidedWithout = readings
    .filter((r): r is JoinedReading & { call: HumanCall } => r.call !== null)
    .map((r) => ({ percent: r.withoutAgreement, call: r.call }));

  const approved = decidedStored.filter((d) => d.call === 'approved').length;
  const rejected = decidedStored.length - approved;
  const sufficient = decidedStored.length >= MIN_DECISIONS && rejected >= MIN_REJECTIONS;

  const partial: Omit<ShadowReview, 'findings'> = {
    capability,
    decisions_counted: decidedStored.length,
    approved,
    rejected,
    no_score: readings.filter((r) => r.percent === null).length,
    undecided: readings.filter((r) => r.call === null).length,
    sweeps: [
      sweep('stored', decidedStored, sufficient),
      sweep('without_agreement', decidedWithout, sufficient),
    ],
    evidence_sufficient: sufficient,
  };

  return { ...partial, findings: buildFindings(partial) };
}
