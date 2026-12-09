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
 * So this tab asserts no ROI figure at all. It states the two numbers the
 * student gave at intake, in their words, and makes every other input a control
 * the reader moves themselves. A number the reader chose is an assumption they
 * own; a number we chose for them is a claim we cannot support. That distinction
 * is the whole design, and the prompt says it out loud so the builder keeps it.
 *
 * PURE. Same context in, byte-identical lines out.
 */
import { bullet, good, type TabContext } from './commandCenterTabContext';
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
    'Source: `plan.derived.understanding.entries` for the two numbers the student actually '
    + 'stated: the entry under dimension `current_workflow` that answers "How many, in a '
    + 'normal week and on the busiest" (the volume), and the entry under `pain_points` that '
    + 'answers "How long it takes today, or how often it goes wrong" (the baseline). Also '
    + '`plan.stories[].workspace.kind` for which work still puts a person in front of a '
    + 'screen, `plan.agents[].autonomy_level` and `plan.agents[].approval_gates` for the '
    + 'review a person still owes, and `plan.releases[].starts_on` for when each saving '
    + 'could begin.',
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
    'Never pre-fill a rate, a volume or a duration the student did not state. Where the '
    + 'intake has no answer, the control starts empty, the figures below it read "set an '
    + 'assumption to see this", and the tab still renders, because an empty model is honest and a '
    + 'guessed one is not. Where the intake does have an answer, seed the control with it, '
    + 'show the student\'s own sentence beside it in quotes, and mark the control "as you '
    + 'stated it" until the reader moves it, at which point it is marked "your assumption".',
  );
  lines.push(
    'Label every derived figure with the arithmetic that produced it, in one line a reader '
    + 'can check: hours a week saved is volume times minutes saved per item, divided by '
    + 'sixty. Nothing on this tab may appear without the inputs that produced it being '
    + 'visible on the same screen.',
  );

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
