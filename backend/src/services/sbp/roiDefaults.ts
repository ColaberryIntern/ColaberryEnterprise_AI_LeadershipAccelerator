/**
 * roiDefaults: the starting numbers the ROI tab opens with, so there is a
 * baseline in the room instead of a blank page.
 *
 * ## Two findings forced this, and the second one is the real story
 *
 * Ali, 2026-12-13: "We have to attempt to fill out the assumptions on the
 * Potential ROI page... we should try to fill out the defaults so we can at
 * least discuss a baseline."
 *
 * The page was blank, and NOT because it was being careful. `commandCenterRoiTab.ts`
 * sourced every seed from `plan.derived.understanding.entries`. Measured
 * 2026-12-13 across all 101 published plans: 0 have `derived` at all. Not one.
 * The tab's data source has never existed, so every ROI page ever rendered was
 * empty, and the "we only show what the student stated" posture was describing
 * a pipeline that never ran rather than a decision anyone made.
 *
 * ## What is NOT here, deliberately
 *
 * `enterpriseIntakeRoi.ts` already computes a return estimate - the "about 312
 * to 624 hours a year, 20-40%" on the admin screen - and that file is stamped
 * "INTERNAL ONLY... They never reach the client". Ali chose on 2026-12-13 to
 * keep it that way: the client-facing page seeds INPUTS, never our estimate of
 * the OUTCOME. So nothing in this module is a percentage of anything saved, and
 * nothing here is model-generated. The outcome is computed in front of the
 * client from numbers they can see and move.
 *
 * ## Why every default is a round number
 *
 * A default of 50 reads as a placeholder. A default of 47 reads as research.
 * Only one of those is true here, so every value below is deliberately round -
 * the roundness is the honesty signal, doing work no label can do alone, for a
 * reader who skims past the badge. Each carries its reason in `why`, which the
 * brief requires on the page beside the control.
 *
 * PURE. No plan read, no I/O. The plan-derived FACTS live in `planFacts()`.
 */
import type { BuildPlan } from './planContract';

/** Where a number on the ROI page came from. Drives its color and its badge. */
export type Provenance =
  /** Counted from their own plan. Not an opinion. */
  | 'from_your_plan'
  /** Arithmetic that is true everywhere, like 52 weeks in a year. */
  | 'fixed'
  /** Ours, chosen to be argued with. The client has not agreed to it. */
  | 'our_starting_point'
  /** The reader moved it. Theirs now. */
  | 'yours';

export const PROVENANCE_LABEL: Record<Provenance, string> = {
  from_your_plan: 'from your plan',
  fixed: 'fixed',
  our_starting_point: 'our starting point, not your number',
  yours: 'your assumption',
};

export interface RoiInput {
  key: string;
  label: string;
  value: number;
  unit: string;
  provenance: Provenance;
  /** One sentence the page prints beside the control. Never omitted. */
  why: string;
}

/**
 * The inputs the page opens with. Round, conservative, and ours.
 *
 * Conservative in the direction that matters: a LOW volume and a SMALL
 * per-item saving, so the first number a client sees understates rather than
 * oversells. A baseline that flatters us is worse than no baseline, because it
 * has to be walked back in the room.
 */
export const ROI_INPUT_DEFAULTS: readonly RoiInput[] = [
  {
    key: 'items_per_week', label: 'Items a week', value: 50, unit: 'items',
    provenance: 'our_starting_point',
    why: 'A round placeholder. Replace it with your own count - it moves every figure below.',
  },
  {
    key: 'minutes_today', label: 'Minutes each takes today', value: 10, unit: 'minutes',
    provenance: 'our_starting_point',
    why: 'A round placeholder for the hands-on time one item costs before any of this runs.',
  },
  {
    key: 'minutes_after', label: 'Minutes each takes once this runs', value: 2, unit: 'minutes',
    provenance: 'our_starting_point',
    why: 'Deliberately not zero: work that moves to a screen still costs someone a moment.',
  },
  {
    key: 'minutes_per_review', label: 'Minutes to release one gated action', value: 5, unit: 'minutes',
    provenance: 'our_starting_point',
    why: 'Every approval gate adds a human decision back. Setting this to zero is how a saving gets overstated.',
  },
  {
    key: 'loaded_rate', label: 'Loaded hourly rate', value: 50, unit: 'dollars an hour',
    provenance: 'our_starting_point',
    why: 'A round placeholder for wage plus overhead. Yours is the only one that matters.',
  },
  {
    key: 'weeks_per_year', label: 'Weeks a year', value: 52, unit: 'weeks',
    provenance: 'fixed',
    why: 'Arithmetic, not an assumption.',
  },
];

/** Counts taken straight from the plan. These are facts and are badged as such. */
export interface PlanFact {
  key: string;
  label: string;
  value: number;
  why: string;
}

export function planFacts(plan: BuildPlan): PlanFact[] {
  const stories = plan.stories ?? [];
  const agents = plan.agents ?? [];
  const gates = new Set<string>();
  for (const a of agents) for (const g of a.approval_gates ?? []) gates.add(g);
  const autonomous = agents.filter((a) => a.autonomy_level === 'acts_autonomously').length;
  const headless = stories.filter((s) => s.workspace?.kind === 'headless').length;
  return [
    { key: 'agents', label: 'Agents in the build', value: agents.length,
      why: 'Counted from your plan.' },
    { key: 'autonomous', label: 'Agents that complete on their own', value: autonomous,
      why: 'Only these remove time outright; the rest move it from doing to checking.' },
    { key: 'gates', label: 'Approval gates', value: gates.size,
      why: 'Each gate is a human decision that happens every time the action does.' },
    { key: 'headless', label: 'Stories with no screen at all', value: headless,
      why: 'Headless work is where time comes back rather than moves.' },
    { key: 'releases', label: 'Releases', value: (plan.releases ?? []).length,
      why: 'The saving arrives in stages, not at once.' },
  ];
}

/**
 * How much of the model rests on our numbers rather than theirs. The brief
 * requires the page to say this out loud as a sentence, because a reader who
 * cannot tell is being misled by omission even when every badge is correct.
 *
 * ## A COUNT, NEVER A PERCENTAGE, AND THAT IS NOT A STYLE CHOICE
 *
 * `commandCenterRoiTab.test.ts` forbids any `\d+%` anywhere in this tab. The
 * first version of this function returned 80 and broke it. The guard is blunt
 * on purpose: "no ROI claim" is a judgment a test cannot make, "no percent
 * sign" is one it can, and a blunt guard that cannot be argued with is worth
 * more than a clever one that can. So the copy changed rather than the guard.
 *
 * "4 of the 5 judgment inputs are ours" is also plainer than "80%", which is
 * the usual way round: the honest phrasing was the readable one.
 */
export interface InputShare {
  /** Inputs seeded from our starting points. */
  ours: number;
  /** Inputs that are a judgment at all, so excluding `fixed` arithmetic. */
  judged: number;
}

export function ourShareOfInputs(inputs: readonly RoiInput[] = ROI_INPUT_DEFAULTS): InputShare {
  const judged = inputs.filter((i) => i.provenance !== 'fixed');
  return {
    ours: judged.filter((i) => i.provenance === 'our_starting_point').length,
    judged: judged.length,
  };
}
