/**
 * commandCenterRoiTab: the potential ROI and time savings tab of the Story 000 prompt.
 *
 * ## Why this tab exists
 *
 * Every other tab answers "what is this system and is it working". None of them
 * answers the question a sponsor actually asks in the room: what is this saving
 * us. Measured 2026-12-09, the spine decomposes work and allocates it between
 * people and agents well, and then stops: nothing anywhere prices a story, and
 * nothing re-scores an allocation once it is made. This tab is the first half of
 * closing that, on the surface a student or a client already opens in front of
 * the person who funds the work.
 *
 * ## The honesty problem this tab has to survive
 *
 * `buildPreviewService.ts` already generates `manual_annual_cost`,
 * `annual_savings` and `roi_pct` by asking a model to make them "reflect hiring
 * 8-15 FTEs", with hardcoded fallbacks behind them. Nothing renders those
 * numbers and nothing should. `frontend/src/config/v2Lab.ts` records the rule in
 * one line: no ROI figure, payback period or readiness rating without evidence,
 * and `caseStudyPublishClaimScan.ts` enforces the same thing on anything
 * published.
 *
 * So this tab asserts no RETURN figure of its own, and that part has not
 * changed: the outcome is computed in front of the client from inputs they can
 * see, and our internal estimate (`enterpriseIntakeRoi.ts`, stamped "INTERNAL
 * ONLY... never reach the client") stays where it is.
 *
 * ## WHAT CHANGED ON 2026-12-13, AND WHY THE OLD RULE WAS WRONG TWICE
 *
 * This tab used to say: never pre-fill a rate, a volume or a duration the
 * student did not state; leave the control empty and print "set an assumption
 * to see this". Ali, looking at the result: "we should try to fill out the
 * defaults so we can at least discuss a baseline."
 *
 * That rule was wrong on its own terms, and separately it was moot.
 *
 * Wrong, because an empty page is not the honest option it was taken for. A
 * client cannot disagree with a blank, so a blank is never corrected; a filled
 * page whose every figure is badged with its source gets argued with, and the
 * argument is where the real numbers come from.
 *
 * Moot, because the seeds it protected never existed. It sourced them from
 * `plan.derived.understanding.entries`; measured 2026-12-13, 0 of 101 published
 * plans carry `derived` at all. Every ROI page ever rendered was blank, and the
 * doctrine in this header was describing a pipeline that had never run.
 *
 * The honesty property survives intact and is now carried by labelling rather
 * than by absence: four distinct badges, and a sentence on the page stating
 * what share of the model rests on OUR numbers. See `roiDefaults.ts`.
 *
 * ## The two authorities this header used to cite
 *
 * It cited `v2Lab.ts` and `caseStudyPublishClaimScan.ts` as if they governed
 * this surface. Checked 2026-12-13: the first governs a PUBLIC lead-capture
 * page shown to anonymous visitors, the second governs PUBLISHED case studies.
 * Neither covers a token-gated client Command Center. They are good rules in
 * their own scope and they are not this module's scope.
 *
 * PURE. Same context in, byte-identical lines out.
 */
import { bullet, good, type TabContext } from './commandCenterTabContext';
import {
  PROVENANCE_LABEL, ROI_INPUT_DEFAULTS, ourShareOfInputs, planFacts,
} from './roiDefaults';
import type { BuildPlan } from './planContract';

/** How many stories put a person in front of a screen, and how many never do. */
export interface HumanTouch {
  /** `workspace.kind === 'workspace'`: a person reaches a surface. */
  workspace: number;
  /** `workspace.kind === 'headless'`: a job or queue, no human surface. */
  headless: number;
  /**
   * Stories carrying no `workspace` at all. Every plan generated before
   * 2026-10-10 has none, and 1,313 of 1,875 published stories were still in that
   * state on 2026-12-09, so this is the common case, not the edge one. It is
   * counted separately and never folded into either answer: an unstated story is
   * not a headless one.
   */
  unstated: number;
}

export function humanTouch(stories: readonly BuildPlan['stories'][number][]): HumanTouch {
  const t: HumanTouch = { workspace: 0, headless: 0, unstated: 0 };
  for (const s of stories) {
    if (s.workspace?.kind === 'workspace') t.workspace += 1;
    else if (s.workspace?.kind === 'headless') t.headless += 1;
    else t.unstated += 1;
  }
  return t;
}

/** The review load the roster implies: who waits for a person, and how often. */
export interface ReviewLoad {
  autonomous: number;
  withApproval: number;
  suggests: number;
  /** Agents carrying at least one approval gate. Each gate is a human decision. */
  gated: number;
  /** Distinct approval gates across the roster: the things a person releases. */
  gates: number;
}

export function reviewLoad(agents: TabContext['agents']): ReviewLoad {
  const r: ReviewLoad = { autonomous: 0, withApproval: 0, suggests: 0, gated: 0, gates: 0 };
  const seen = new Set<string>();
  for (const a of agents) {
    if (a.autonomy_level === 'acts_autonomously') r.autonomous += 1;
    else if (a.autonomy_level === 'acts_with_approval') r.withApproval += 1;
    else if (a.autonomy_level === 'suggests') r.suggests += 1;
    const gates = a.approval_gates ?? [];
    if (gates.length) r.gated += 1;
    for (const g of gates) seen.add(g);
  }
  r.gates = seen.size;
  return r;
}

/**
 * The tenth tab.
 *
 * Reads the roster and the story list for the shape of the work, and points the
 * builder at `plan.derived.understanding` for the only two quantities the
 * student actually stated: how many of these happen, and how long one takes
 * today.
 */
export function roiTab(c: TabContext): string[] {
  const { plan, agents, releases } = c;
  const touch = humanTouch(plan.stories);
  const load = reviewLoad(agents);
  const lines: string[] = [];

  lines.push('### 10. Potential ROI and time savings');
  lines.push(
    'Source: `plan.stories[].workspace.kind` for which work still puts a person in front of a '
    + 'screen, `plan.agents[].autonomy_level` and `plan.agents[].approval_gates` for the review '
    + 'a person still owes, and `plan.releases[].starts_on` for when each saving could begin. '
    + 'Those are counts from the plan itself and are facts. Every other input is seeded from '
    + 'the starting points listed below, which are OURS, not theirs.',
  );
  lines.push(
    'Do NOT read `plan.derived.understanding`. It does not exist: measured 2026-12-13, 0 of 101 '
    + 'published plans carry a `derived` key at all, which is why this page rendered blank every '
    + 'time it was ever built. A source that has never once been populated is not a cautious '
    + 'default, it is a dead reference, and a page built on one shows a reader nothing.',
  );

  lines.push(
    'This tab states no return figure of its own, and that is deliberate rather than '
    + 'cautious. Two numbers here came from the student and are quoted as theirs. Every '
    + 'other input is a control the reader moves: volume, minutes per item today, minutes '
    + 'per item once the agent runs it, minutes a reviewer spends releasing a gated action, '
    + 'the loaded hourly rate, and what the build itself cost. A number the reader chose is '
    + 'an assumption they own. A number we chose for them is a claim we cannot support, and '
    + 'this product does not ship those.',
  );

  lines.push(
    '**Open with every control already filled in, and badge each one with where its number came '
    + 'from.** This reverses the rule this tab shipped with, on Ali\'s instruction of 2026-12-13: '
    + '"we should try to fill out the defaults so we can at least discuss a baseline". An empty '
    + 'page is not the honest option it was taken for - it gives a client nothing to disagree '
    + 'with, and a number nobody can argue with is never corrected. A filled page whose every '
    + 'figure is labelled with its source is both honest and useful.',
  );
  lines.push(
    'Four badges, and they must be visually distinct, not four shades of the same thing: **from '
    + 'your plan** (counted from their own document, a fact), **fixed** (arithmetic such as 52 '
    + 'weeks in a year), **our starting point, not your number** (ours, chosen to be argued '
    + 'with), and **your assumption** (they moved it). A control flips to "your assumption" the '
    + 'moment it is touched, and a reset returns every one to its badge above.',
  );
  lines.push(
    'The page must say out loud, as a sentence and not only as badges, what share of the total '
    + 'rests on OUR starting points rather than theirs. A reader who would have to count the '
    + 'badges to work that out is being misled by omission even when every badge is correct.',
  );
  lines.push(
    '**Our own return estimate stays out of this page.** The figure in the internal brief - a '
    + 'percentage of their hours this could take back - is an estimate for us, stamped internal '
    + 'in `enterpriseIntakeRoi.ts`, and putting it here would turn a sales estimate into a '
    + 'promise. Seed INPUTS, never an outcome. The outcome is computed in front of the client '
    + 'from numbers they can see and change.',
  );
  lines.push(
    'Label every derived figure with the arithmetic that produced it, in one line a reader '
    + 'can check: hours a week saved is volume times minutes saved per item, divided by '
    + 'sixty. Nothing on this tab may appear without the inputs that produced it being '
    + 'visible on the same screen.',
  );

  lines.push('');
  lines.push('Seed the controls with exactly these, and print each `why` beside its control:');
  for (const i of ROI_INPUT_DEFAULTS) {
    lines.push(bullet(
      `**${i.label}: ${i.value} ${i.unit}** - badge "${PROVENANCE_LABEL[i.provenance]}". ${i.why}`,
    ));
  }
  const share = ourShareOfInputs();
  lines.push(bullet(
    `By that split, **${share.ours} of the ${share.judged} judgment inputs are ours rather than `
    + 'theirs** on first load. Say that as a sentence on the page, above the result, in counts '
    + 'rather than a share: a reader converts "4 of 5" into doubt faster than a percentage.',
  ));
  lines.push('');
  lines.push('And these are counted from their own plan, so they are facts and badged "from your plan":');
  for (const f of planFacts(plan)) {
    lines.push(bullet(`**${f.label}: ${f.value}** - ${f.why}`));
  }

  lines.push('');
  lines.push('What your own plan already says about where the time goes:');
  if (touch.workspace || touch.headless) {
    lines.push(bullet(
      `**${touch.headless} of ${plan.stories.length} stories are headless**, with no human surface at all, `
      + `and **${touch.workspace} put a person in front of a screen**. Headless work is where the `
      + 'time comes back; workspace work is where it moves rather than disappears.',
    ));
  }
  if (touch.unstated) {
    lines.push(bullet(
      `**${touch.unstated} stories do not say** whether a person reaches them. Show them as a `
      + 'third, hatched band labelled "not stated", never folded into either side. A story '
      + 'that has not answered is not a story that answered "headless".',
    ));
  }
  if (agents.length) {
    lines.push(bullet(
      `**${load.autonomous} of your ${agents.length} agents complete on their own**, `
      + `${load.withApproval} prepare and wait for a person, and ${load.suggests} only draft. `
      + 'Only the first group removes time. The second moves it from doing to checking, '
      + 'which is a real saving and a smaller one, and the tab must show it as its own band.',
    ));
  }
  if (load.gates) {
    lines.push(bullet(
      `**${load.gates} approval gates** across ${load.gated} agents. Each one is a human `
      + 'decision that happens every time the action does, so each is a row in the review '
      + 'column with its own minutes control. A gate with no minutes set is the single '
      + 'easiest way to overstate a saving.',
    ));
  }
  if (releases.length) {
    lines.push(bullet(
      `**${releases.length} releases**, so the saving arrives in stages rather than at once. `
      + 'Phase it by `starts_on` and show nothing before the first release ships.',
    ));
  }

  lines.push('');
  lines.push(good(
    'a savings waterfall across the top: hours a week today, minus what goes headless, minus '
    + 'what shrinks but stays human, plus the review time the gates add back, ending at hours '
    + 'a week saved. Every bar is drawn from the controls and every bar is labelled with its '
    + 'own arithmetic. Under it, the assumption panel: one labelled slider per input, each '
    + 'showing its current value and whether it came from the student or from the reader, '
    + 'and a reset that returns every control to what the intake stated. The whole page '
    + 'recomputes as a slider moves, with no save and no server call. Beside the waterfall, '
    + 'a flow of where an item travels today versus once this runs, the two paths drawn one '
    + 'above the other so the removed steps are visibly removed. Then a per-release timeline '
    + 'showing when each saving starts, and a table of every agent with its autonomy, its '
    + 'gates, the minutes assigned to each and the hours that agent is responsible for. '
    + 'Color every figure by confidence, not by size: green where the input came from the '
    + 'student, amber where the reader set it, grey and hatched where nothing is set yet. A '
    + 'reader must be able to tell at a glance how much of the total rests on their own '
    + 'guesses, and the page says that share out loud as a sentence.',
  ));
  lines.push(
    'Include a one-line statement of what would turn this from a model into a measurement: '
    + 'the system logging how long each run actually took, and how often a gate was released '
    + 'without a change. Until that exists, the page header says "modelled, not measured", '
    + 'and it says it every time, not only the first.',
  );
  lines.push('');
  return lines;
}
