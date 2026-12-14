/**
 * The ROI tab states no return figure, and must keep not stating one.
 *
 * The risk this tab carries is not that it renders wrong, it is that it renders
 * a number nobody can defend. `buildPreviewService.ts` already produces
 * `roi_pct` by asking a model to make the manual cost "reflect hiring 8-15
 * FTEs", with hardcoded fallbacks behind it, and `v2Lab.ts` records the standing
 * rule against shipping an unevidenced ROI figure or payback period. So the
 * assertions below pin the honesty properties first and the richness second.
 *
 * The counting helpers are tested against the three states that actually occur
 * in production: on 2026-12-09, of 1,875 published stories, 280 said
 * `workspace`, 282 said `headless`, and 1,313 said nothing at all.
 */
import { roiTab, humanTouch, reviewLoad } from '../commandCenterRoiTab';
import { PROVENANCE_LABEL, ROI_INPUT_DEFAULTS } from '../roiDefaults';
import type { TabContext } from '../commandCenterTabContext';
import type { BuildPlan } from '../planContract';

type Story = BuildPlan['stories'][number];
type Agent = NonNullable<BuildPlan['agents']>[number];

const story = (id: string, kind?: 'workspace' | 'headless'): Story => ({
  id,
  release: 'R1',
  title: `Story ${id}`,
  narrative: 'As a user, I want a thing, so that an outcome.',
  fulfills: ['REQ-001'],
  owner_agent: 'Agent One',
  acceptance: ['Given a thing', 'When it happens', 'Trust it is logged'],
  task_guidance: 'Do the thing.',
  failure_paths: ['It does not happen'],
  ...(kind ? { workspace: { kind, ref: 'somewhere' } } : {}),
}) as Story;

const agent = (name: string, autonomy: Agent['autonomy_level'], gates: string[] = []): Agent => ({
  id: `AGENT-${name}`,
  name,
  purpose: 'Does a thing.',
  trigger_type: 'event',
  trigger: 'Something happens',
  inputs: ['A'],
  outputs: ['B'],
  autonomy_level: autonomy,
  approval_gates: gates,
  escalation_rules: [],
  skills: [],
  owns: [],
}) as Agent;

const ctx = (over: Partial<TabContext> = {}): TabContext => ({
  plan: {
    project_name: 'Thing',
    descriptor: 'A thing',
    requirements: [],
    releases: [],
    stories: [],
  } as unknown as BuildPlan,
  schedule: null,
  kpis: [],
  safes: [],
  systems: [],
  roles: [],
  allRoles: [],
  agents: [],
  handoffs: [],
  artifacts: [],
  releases: [],
  dueBy: new Map(),
  ...over,
} as TabContext);

const withPlan = (stories: Story[], agents: Agent[] = [], releases: BuildPlan['releases'] = []): TabContext => ctx({
  plan: {
    project_name: 'Thing', descriptor: 'A thing', requirements: [], releases, stories,
  } as unknown as BuildPlan,
  agents,
  releases,
});

describe('humanTouch', () => {
  it('counts the three states separately and never folds unstated into headless', () => {
    const t = humanTouch([story('1', 'workspace'), story('2', 'headless'), story('3')]);
    expect(t).toEqual({ workspace: 1, headless: 1, unstated: 1 });
  });

  it('treats a plan with no workspace field at all as entirely unstated', () => {
    expect(humanTouch([story('1'), story('2')])).toEqual({ workspace: 0, headless: 0, unstated: 2 });
  });

  it('returns zeroes for an empty story list rather than throwing', () => {
    expect(humanTouch([])).toEqual({ workspace: 0, headless: 0, unstated: 0 });
  });
});

describe('reviewLoad', () => {
  it('counts each autonomy level and the agents that carry a gate', () => {
    const r = reviewLoad([
      agent('A', 'acts_autonomously'),
      agent('B', 'acts_with_approval', ['Overtime']),
      agent('C', 'suggests', ['Overtime', 'Temp agency']),
    ]);
    expect(r).toEqual({ autonomous: 1, withApproval: 1, suggests: 1, gated: 2, gates: 2 });
  });

  it('counts a gate named by two agents once, because it is one human decision', () => {
    const r = reviewLoad([
      agent('A', 'acts_with_approval', ['Overtime']),
      agent('B', 'acts_with_approval', ['Overtime']),
    ]);
    expect(r.gated).toBe(2);
    expect(r.gates).toBe(1);
  });

  it('survives an agent with no approval_gates array', () => {
    const bare = { ...agent('A', 'acts_autonomously') } as Agent;
    delete (bare as { approval_gates?: unknown }).approval_gates;
    expect(reviewLoad([bare]).gates).toBe(0);
  });
});

describe('roiTab', () => {
  it('asserts no return figure, payback period or currency amount of its own', () => {
    const text = roiTab(withPlan(
      [story('1', 'headless'), story('2', 'workspace')],
      [agent('A', 'acts_autonomously'), agent('B', 'acts_with_approval', ['Overtime'])],
    )).join('\n');
    expect(text).not.toMatch(/\$[\d,]/);
    expect(text).not.toMatch(/\b\d+(\.\d+)?\s*%/);
    expect(text).not.toMatch(/payback (period|of)\b/i);
    expect(text).not.toMatch(/\broi of\b/i);
  });

  /*
   * REWRITTEN 2026-12-13. This test used to REQUIRE `plan.derived.understanding.entries`,
   * `current_workflow` and `pain_points` - the tab's original seed source. Measured that day,
   * 0 of 101 published plans carry a `derived` key at all, so the tab was pinned to a path that
   * has never once been populated and the page rendered blank every time it was ever built.
   *
   * The assertion is inverted rather than deleted: naming the dead path is now a failure, so
   * nobody restores it by copying an older version of this file.
   */
  it('sources what the plan actually has, and never the key no plan has ever carried', () => {
    const text = roiTab(withPlan([story('1')])).join('\n');
    expect(text).toContain('### 10. Potential ROI and time savings');
    expect(text).toContain('plan.stories[].workspace.kind');
    expect(text).toContain('plan.agents[].autonomy_level');
    expect(text).toContain('plan.releases[].starts_on');
    expect(text).toContain('Do NOT read `plan.derived.understanding`');
    // named exactly once, inside that prohibition, and nowhere as an instruction to read it
    expect(text.split('plan.derived.understanding').length - 1).toBe(1);
  });

  /*
   * REVERSED 2026-12-13 on Ali's instruction: "we should try to fill out the defaults so we can
   * at least discuss a baseline." The old rule left every control empty. That is not the honest
   * option it was taken for - a client cannot disagree with a blank, so a blank is never
   * corrected - and it was moot anyway, because the seeds it protected never existed.
   *
   * The honesty property it was protecting did not go away; it moved from ABSENCE to LABELLING,
   * and this test now pins the labelling instead. "modelled, not measured" survives untouched.
   */
  it('opens filled in, with every number badged by where it came from', () => {
    const text = roiTab(withPlan([story('1')])).join('\n');
    expect(text).toContain('Open with every control already filled in');
    expect(text).toContain('our starting point, not your number');
    expect(text).toContain('from your plan');
    expect(text).toContain('your assumption');
    expect(text).toContain('modelled, not measured');
    // the old doctrine must not survive anywhere in the brief
    expect(text).not.toContain('Never pre-fill');
    expect(text).not.toContain('set an assumption to see this');
  });

  it('seeds concrete starting values and prints the reason beside each', () => {
    const text = roiTab(withPlan([story('1')])).join('\n');
    expect(text).toContain('**Items a week: 50 items**');
    expect(text).toContain('**Minutes each takes today: 10 minutes**');
    expect(text).toContain('**Weeks a year: 52 weeks** - badge "fixed"');
    // every seeded input carries its own why, so none can ship as a bare number
    for (const why of ['A round placeholder', 'Deliberately not zero', 'Arithmetic, not an assumption']) {
      expect(text).toContain(why);
    }
  });

  /*
   * A MUTATION CAUGHT THIS GAP. The badge vocabulary exists in two places: the RULE paragraph,
   * where it is prose, and each SEED line, where it comes from PROVENANCE_LABEL. Renaming the
   * label to "default" left every test green, because the rule still spelled out the long
   * phrase. Two copies that can disagree is the whole problem, so this ties them: every badge
   * a seed actually carries must be the one the rule names.
   */
  it('every seeded input carries the exact badge the rule names, so the two cannot drift', () => {
    const t = roiTab(withPlan([story('1')])).join('\n');
    for (const input of ROI_INPUT_DEFAULTS) {
      const badge = PROVENANCE_LABEL[input.provenance];
      expect(t).toContain(`**${input.label}: ${input.value} ${input.unit}** - badge "${badge}"`);
      expect(t).toContain(badge);
    }
  });

  /*
   * THE PARITY TEST ABOVE IS NOT ENOUGH ON ITS OWN, and a second mutation proved it.
   * Renaming PROVENANCE_LABEL.our_starting_point to "default" left it green, because it
   * derives its expectation from the very constant under test - both sides move together
   * and the comparison is a tautology. The wording itself is the honesty mechanism here,
   * so it is pinned LITERALLY. "our starting point, not your number" tells a client this
   * number is ours; "default" tells them nothing and reads as a setting.
   */
  it('the badge wording itself is pinned, not just its agreement with itself', () => {
    expect(PROVENANCE_LABEL.our_starting_point).toBe('our starting point, not your number');
    expect(PROVENANCE_LABEL.from_your_plan).toBe('from your plan');
    expect(PROVENANCE_LABEL.yours).toBe('your assumption');
    expect(PROVENANCE_LABEL.fixed).toBe('fixed');
    const t = roiTab(withPlan([story('1')])).join('\n');
    expect(t).toContain('badge "our starting point, not your number"');
  });

  it('states how many inputs are ours as a COUNT, because a percent is banned here', () => {
    const text = roiTab(withPlan([story('1')])).join('\n');
    expect(text).toContain('judgment inputs are ours rather than');
    expect(text).not.toMatch(/\b\d+(\.\d+)?\s*%/);
  });

  it('keeps our internal return estimate off the client page', () => {
    const text = roiTab(withPlan([story('1')])).join('\n');
    expect(text).toContain('Our own return estimate stays out of this page');
    expect(text).toContain('enterpriseIntakeRoi.ts');
    expect(text).toContain('Seed INPUTS, never an outcome');
  });

  it('carries a what-good-looks-like paragraph with the waterfall and the sliders', () => {
    const text = roiTab(withPlan([story('1')])).join('\n');
    expect(text).toContain('**What good looks like:**');
    expect(text).toContain('savings waterfall');
    expect(text).toContain('one labelled slider per input');
  });

  it('states the real story split when the plan says, and keeps unstated its own band', () => {
    const text = roiTab(withPlan([
      story('1', 'headless'), story('2', 'headless'), story('3', 'workspace'), story('4'),
    ])).join('\n');
    expect(text).toContain('**2 of 4 stories are headless**');
    expect(text).toContain('**1 put a person in front of a screen**');
    expect(text).toContain('**1 stories do not say**');
    expect(text).toContain('never folded into either side');
  });

  it('omits the story-split line entirely when no story states a workspace', () => {
    const text = roiTab(withPlan([story('1'), story('2')])).join('\n');
    expect(text).not.toContain('are headless**');
    expect(text).toContain('**2 stories do not say**');
  });

  it('reports the roster split and the gate count as separate claims', () => {
    const text = roiTab(withPlan(
      [story('1')],
      [
        agent('A', 'acts_autonomously'),
        agent('B', 'acts_autonomously'),
        agent('C', 'acts_with_approval', ['Overtime']),
      ],
    )).join('\n');
    expect(text).toContain('**2 of your 3 agents complete on their own**');
    expect(text).toContain('1 prepare and wait for a person');
    expect(text).toContain('**1 approval gates** across 1 agents');
  });

  it('says nothing about agents or gates when the roster is empty', () => {
    const text = roiTab(withPlan([story('1')])).join('\n');
    expect(text).not.toContain('agents complete on their own');
    expect(text).not.toContain('approval gates** across');
  });

  it('is pure: the same context twice gives byte-identical lines', () => {
    const c = withPlan([story('1', 'headless')], [agent('A', 'suggests')]);
    expect(roiTab(c)).toEqual(roiTab(c));
  });
});
