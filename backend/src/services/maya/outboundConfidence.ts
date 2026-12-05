import { Op } from 'sequelize';
import MayaOutboundApproval from '../../models/MayaOutboundApproval';
import type { ExplorerDecisionContext } from '../explorerGrowth/drafts/explorerDecisionContext';

/**
 * A confidence percentage for one queued message, composed from measured inputs, with the inputs
 * shown.
 *
 * ── WHAT ALI ASKED FOR, AND WHICH OPTION HE PICKED ──────────────────────────────────────────
 *
 * Ali, 2026-12-04: *"Also add a % Confidence score to the record."* Offered a single opaque number
 * or a composed score with its inputs visible, he chose the composed one. So this returns the
 * percentage AND every input behind it, and the screen prints them side by side. A number a
 * reviewer cannot take apart is a number they have to either trust or ignore, and this one is
 * going to be used to decide whether a real learner gets a real email.
 *
 * ── THIS SCORE IS NOT ALLOWED TO FLATTER THE SYSTEM ─────────────────────────────────────────
 *
 * Measured against production on 2026-12-04, the Governor decisions behind every message that has
 * actually been queued or sent score e=0..7, i=0..1, f=0, on axes whose observed maxima across
 * 5,914 decisions are 82, 52 and 29. Every one of those decisions is `mode = shadow` and
 * `ai_involved = false`. In other words: the people Maya has picked so far have almost no
 * recorded engagement signal.
 *
 * A composition tuned to produce a comfortable number from those inputs would be a lie with a
 * percent sign on it. This one reads LOW for exactly those messages, on purpose, and that is the
 * finding rather than a defect in the formula. The point of showing a confidence at all is to let
 * a reviewer see when the system is guessing.
 *
 * ── AN ABSENT INPUT IS NOT A ZERO ───────────────────────────────────────────────────────────
 *
 * The rule `explorerDecisionContext.ts` states for the raw scores applies with more force once
 * they are being weighted: `Number(null)` is 0, so a missing input scored as zero would silently
 * assert "no engagement" about somebody we simply have no reading for. An input that is not
 * recorded is dropped from the weighted mean, its weight leaves the denominator, and it is
 * reported as `recorded: false`. A message with nothing recorded gets no percentage at all, not a
 * zero per cent.
 *
 * ── READ ONLY ───────────────────────────────────────────────────────────────────────────────
 *
 * Nothing here writes, and nothing here decides. It cannot approve, hold, or reorder anything;
 * the number is shown to a person who then clicks or does not.
 */

/**
 * The scale the three Governor axes are read on.
 *
 * Stated as an assumption rather than a fact: the columns are bare `SMALLINT` with no constraint,
 * and no module declares a range. The evidence for 0-100 is `MIN_E_SCORE = 25` in
 * `explorerAliOutreachService.ts`, described there as the line below which "they have not really
 * engaged", and the observed production maxima of 82 / 52 / 29. Values are clamped, so a future
 * rescale cannot produce a percentage above 100.
 */
const SCORE_SCALE = 100;

/** One measured input, its weight, and what it contributed. */
export interface ConfidenceInput {
  key: string;
  /** What the screen calls it. */
  label: string;
  /** Why it is in the score at all, in one sentence. */
  why: string;
  /** Share of the total this input carries when it is recorded. */
  weight: number;
  /** The raw measurement, as text, so the screen never has to reconstruct it. */
  measured: string;
  /** 0..1, or null when there is nothing recorded. */
  normalized: number | null;
  recorded: boolean;
}

export interface OutboundConfidence {
  /** 0..100, or null when not one input was recorded. Never a zero standing in for "unknown". */
  percent: number | null;
  /** The share of total weight that was actually recorded. Low means a thin score. */
  coverage: number;
  inputs: ConfidenceInput[];
  /** Plain sentences about why this number should be read carefully. */
  caveats: string[];
}

export interface ConfidenceDeps {
  /** Past human decisions on messages from the same composer family. */
  agreement: (capability: string) => Promise<{ approved: number; rejected: number }>;
}

function defaultDeps(): ConfidenceDeps {
  return { agreement: measureAgreement };
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/**
 * The weighted mean, as one function, because two things now compute it.
 *
 * `composeConfidence` uses it to produce the live percentage, and `outboundShadowReview` uses it
 * to recompose a stored reading with one input removed. Those two must agree exactly or the
 * shadow analysis would be grading a formula the product does not use, so the arithmetic lives
 * here once rather than being written out twice.
 *
 * `exclude` drops inputs by key before the mean, and the dropped weight leaves the DENOMINATOR
 * rather than counting as zero - the same rule an unrecorded input follows, for the same reason.
 * Returns null when nothing is left to average, which is "no score", never zero per cent.
 */
export function weightedPercent(
  inputs: ReadonlyArray<Pick<ConfidenceInput, 'key' | 'weight' | 'normalized' | 'recorded'>>,
  exclude: ReadonlyArray<string> = [],
): number | null {
  const used = inputs.filter((i) =>
    i.recorded && typeof i.normalized === 'number' && Number.isFinite(i.normalized)
    && !exclude.includes(i.key));
  const usedWeight = used.reduce((s, i) => s + i.weight, 0);
  if (usedWeight === 0) return null;
  const weighted = used.reduce((s, i) => s + i.weight * (i.normalized as number), 0);
  return Math.round((weighted / usedWeight) * 100);
}

function axis(value: number | null): number | null {
  return value === null || !Number.isFinite(value) ? null : clamp01(value / SCORE_SCALE);
}

/**
 * How often a person has said yes to a message from this capability, rather than no.
 *
 * This is the only input that measures the REVIEWER rather than the recipient, and it is the one
 * most directly about the question being asked, which is whether Ali would approve this. It
 * counts only decisions a recorded human made: `decided_by` cannot hold a `system:` value at all
 * (the database rejects that shape), so every row counted here is somebody's actual click.
 */
async function measureAgreement(capability: string): Promise<{ approved: number; rejected: number }> {
  const cap = String(capability || '').trim();
  if (!cap) return { approved: 0, rejected: 0 };
  const [approved, rejected] = await Promise.all([
    MayaOutboundApproval.count({
      where: { capability: cap, status: { [Op.in]: ['sent', 'sending', 'approved', 'failed'] }, decided_by: { [Op.ne]: null } },
    }),
    MayaOutboundApproval.count({ where: { capability: cap, status: 'rejected' } }),
  ]);
  return { approved, rejected };
}

/**
 * How clear the Governor's own choice was.
 *
 * Not how good the choice was - this module cannot know that - but how far ahead the chosen action
 * was of the runner-up. A decision that picked one of two near-identical candidates tells a
 * reviewer something different from one that had a clear winner, and that difference is visible in
 * the recorded tiers and scores without any judgement being added here.
 */
function decisionClarity(decision: ExplorerDecisionContext): { normalized: number | null; measured: string } {
  const ranked = decision.candidates
    .filter((c) => c.priority_tier !== null || c.intra_tier_score !== null)
    .sort((a, b) =>
      (a.priority_tier ?? 1e9) - (b.priority_tier ?? 1e9)
      || (b.intra_tier_score ?? -1e9) - (a.intra_tier_score ?? -1e9));

  if (ranked.length === 0) return { normalized: null, measured: 'no candidate was scored' };
  if (ranked.length === 1) {
    return { normalized: 1, measured: 'only one action was available, so there was nothing to choose between' };
  }

  const [first, second] = ranked;
  if (first.priority_tier !== null && second.priority_tier !== null && first.priority_tier !== second.priority_tier) {
    return { normalized: 1, measured: `chosen action was a whole tier ahead (tier ${first.priority_tier} vs ${second.priority_tier})` };
  }
  const a = first.intra_tier_score;
  const b = second.intra_tier_score;
  if (a === null || b === null) {
    return { normalized: null, measured: 'the top two candidates were not both scored' };
  }
  const spread = Math.abs(a) + Math.abs(b) || 1;
  const margin = clamp01(Math.abs(a - b) / spread);
  return { normalized: margin, measured: `top two scored ${a} and ${b} in the same tier` };
}

/**
 * Compose the score.
 *
 * `decision` is null for anything Maya composed outside Explorer Growth, and that is a normal
 * state: those messages get a score built from the inputs that do exist, with the coverage figure
 * saying how much of the picture was available.
 */
export async function composeConfidence(
  row: Pick<MayaOutboundApproval, 'capability'>,
  decision: ExplorerDecisionContext | null,
  deps: ConfidenceDeps = defaultDeps(),
): Promise<OutboundConfidence> {
  const agreement = await deps.agreement(row.capability);
  const decided = agreement.approved + agreement.rejected;
  const clarity = decision ? decisionClarity(decision) : { normalized: null, measured: 'not an Explorer Growth decision' };

  const inputs: ConfidenceInput[] = [
    {
      key: 'engagement',
      label: 'Their engagement (E)',
      why: 'Whether this person has actually been doing anything with us.',
      weight: 30,
      measured: decision ? (decision.e_score === null ? 'not recorded' : `${decision.e_score} of ${SCORE_SCALE}`) : 'no Governor decision',
      normalized: decision ? axis(decision.e_score) : null,
      recorded: Boolean(decision && decision.e_score !== null),
    },
    {
      key: 'intent',
      label: 'Their intent (I)',
      why: 'Whether they have shown signs of wanting to go further.',
      weight: 20,
      measured: decision ? (decision.i_score === null ? 'not recorded' : `${decision.i_score} of ${SCORE_SCALE}`) : 'no Governor decision',
      normalized: decision ? axis(decision.i_score) : null,
      recorded: Boolean(decision && decision.i_score !== null),
    },
    {
      key: 'fit',
      label: 'Their fit (F)',
      why: 'Whether what we offer matches what they came for.',
      weight: 15,
      measured: decision ? (decision.f_score === null ? 'not recorded' : `${decision.f_score} of ${SCORE_SCALE}`) : 'no Governor decision',
      normalized: decision ? axis(decision.f_score) : null,
      recorded: Boolean(decision && decision.f_score !== null),
    },
    {
      key: 'clarity',
      label: 'How clear the choice was',
      why: 'How far ahead the chosen action was of the next best one.',
      weight: 15,
      measured: clarity.measured,
      normalized: clarity.normalized,
      recorded: clarity.normalized !== null,
    },
    {
      key: 'agreement',
      label: 'Your past agreement',
      why: 'How often a person has approved rather than rejected a message like this.',
      weight: 20,
      measured: decided === 0
        ? 'no message like this has been decided yet'
        : `${agreement.approved} approved, ${agreement.rejected} rejected`,
      normalized: decided === 0 ? null : agreement.approved / decided,
      recorded: decided > 0,
    },
  ];

  const used = inputs.filter((i) => i.recorded && i.normalized !== null);
  const totalWeight = inputs.reduce((s, i) => s + i.weight, 0);
  const usedWeight = used.reduce((s, i) => s + i.weight, 0);
  const percent = weightedPercent(inputs);

  const caveats: string[] = [];
  if (usedWeight === 0) {
    caveats.push('Nothing behind this message is recorded, so there is no score to give. That is not a low score, it is no score.');
  }
  if (usedWeight > 0 && usedWeight < totalWeight) {
    const missing = inputs.filter((i) => !i.recorded).map((i) => i.label).join(', ');
    caveats.push(`Not every input was recorded. Missing: ${missing}. The score is a weighted mean of what was.`);
  }
  if (decided > 0 && decided < 10) {
    caveats.push(`Your past agreement is measured over only ${decided} decision${decided === 1 ? '' : 's'}, which is too few to predict much yet.`);
  }
  if (decision && decision.mode === 'shadow') {
    caveats.push('The Governor recorded this decision in shadow mode, so the decision itself was never treated as live.');
  }
  if (decision && !decision.ai_involved) {
    caveats.push('No model took part in this choice. It came from the rules alone.');
  }

  return {
    percent,
    coverage: Math.round((usedWeight / totalWeight) * 100),
    inputs,
    caveats,
  };
}
