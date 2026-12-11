/**
 * STORY-950 — the Product Demo, the third and last of a build's three surfaces.
 *
 * WHAT IT IS. The presentation a client is actually sent: what we are building FOR THEM, what
 * it looks like, and how a person moves through it. It opens on the product, walks the screens,
 * and ends on the next step. It is the answer to the question neither of the other two surfaces
 * answers.
 *
 * WHY A THIRD SURFACE AND NOT A TAB ON EITHER OF THE OTHER TWO. A build has three audiences and
 * they ask three different questions:
 *
 *   STORY-000  Command Center   "How does it get made, by whom, and when?"   — the build
 *   STORY-900  Connected demo   "What does it look like running?"            — the product, operated
 *   STORY-950  Product demo     "What am I getting, and how do I use it?"    — the product, explained
 *
 * Before this story existed, a client was shown the schedule and the operating screens and was
 * left to infer the thing itself. That is backwards: the digital asset is what they are buying.
 *
 * WHY IT IS BUILT LAST. It LINKS to the other two rather than reproducing them, so both must
 * exist first. The numbering says so: 950 sits after 900 and clear of plan stories (STORY-001…),
 * and still matches the validator's `/^STORY-\d{3,4}$/`.
 *
 * WHY IT IS INJECTED RATHER THAN GENERATED. Same reasons as STORY-000 and STORY-900 (see
 * `commandCenterStory.ts`): identical in shape across a cohort so it can be taught and reviewed
 * in one sitting, impossible for the decomposer to rename or merge away, and outside the plan
 * and the traceability gate because it fulfils no requirement of the builder's system.
 *
 * WHY THE ACCEPTANCE CRITERIA ARE SO SPECIFIC. Every one of them is a defect that has actually
 * shipped in a hand-built deck and had to be found by looking at the printed pages:
 *   - a deck that led with the management view and buried the product
 *   - a client's logo lifted off their website, which reads as impersonation
 *   - "0% success rate" printed for a number nothing had measured
 *   - a print that stacked every three-column slide into one, because the print engine lays the
 *     page out far narrower than the paper and every responsive breakpoint fires
 * A brief that says "make it good" prevents none of those. These say what must be true.
 *
 * Pure functions only. No I/O. Type-only imports, so this module pulls in no model barrel.
 */
import type { BuildPlan, PlanRequirement, PlanStory, PlanAgent } from './planContract';
import { formFactorLabel } from './planFormFactor';

/** Stable. 950 keeps it clear of plan stories and places it after the connected demo it links to. */
export const PRODUCT_DEMO_STORY_ID = 'STORY-950';
export const PRODUCT_DEMO_TITLE = 'STORY-950 · Build your product demo';
export const PRODUCT_DEMO_NARRATIVE =
  'As a builder, I want a presentation that shows the client the product we are building for them, '
  + 'so that someone who has never read the plan can see what they are getting and decide.';

/**
 * WHERE it lives. Not the repo root (the Command Center) and not `demo/` (the connected demo).
 * Its own directory, because it is sent to people who get no other part of the repository and
 * because the serve map treats each surface as a separately publishable unit.
 */
export const PRODUCT_DEMO_DIR = 'product-demo/';
export const PRODUCT_DEMO_ENTRY_PATH = `${PRODUCT_DEMO_DIR}index.html`;

/** The other two surfaces, by the paths this story has to link to. */
const COMMAND_CENTER_ENTRY_PATH = 'command-center/index.html';
const CONNECTED_DEMO_ENTRY_PATH = 'demo/index.html';
const PLAN_FILE_PATH = '.colaberry/plan.json';

/**
 * Gherkin-style, exactly one line starting with "Trust", every path in a "then" clause so
 * `criterionPaths` can check it — the house pattern the other two acceptance sets follow.
 */
export const PRODUCT_DEMO_ACCEPTANCE: readonly string[] = [
  `Given the product demo, when ${PRODUCT_DEMO_ENTRY_PATH} is opened, then its first screen says what is being built and for whom, and the build schedule appears nowhere before it.`,
  `Given ${PRODUCT_DEMO_ENTRY_PATH}, when it is saved anywhere, then it is one self-contained file that opens with no server, no build step and no network, and contains no <img> element.`,
  `Given ${PLAN_FILE_PATH}, when any claim is made in the presentation, then it names the requirement, story, agent or guardrail id it comes from, and a number nothing has measured is shown as not measured rather than as zero.`,
  'Given the client\'s brand, when their colors are used, then they appear only inside the product being shown, the surrounding page carries Colaberry chrome, and the client\'s logo appears nowhere.',
  `Given the presentation, when it is printed or saved as PDF, then every slide prints to exactly one page in landscape with nothing cut off, and the layout matches the screen rather than collapsing to one column.`,
  `Given the other two surfaces, when the presentation refers to them, then it links to ${COMMAND_CENTER_ENTRY_PATH} and ${CONNECTED_DEMO_ENTRY_PATH} in a new tab and reproduces neither.`,
  'Given the last screen, when it is reached, then it names one next step the reader can take, and offers no action that has no working destination.',
  'Trust — nothing in the presentation is presented as built, measured or agreed unless the plan says it is.',
] as const;

export function productDemoStorySeed(): { id: string; release: null; acceptance: string[] } {
  return { id: PRODUCT_DEMO_STORY_ID, release: null, acceptance: [...PRODUCT_DEMO_ACCEPTANCE] };
}

const bullet = (s: string): string => `- ${s}`;

const workspaceStories = (plan: BuildPlan): PlanStory[] =>
  (plan.stories ?? []).filter((s) => s.workspace?.kind === 'workspace');

const headlessStories = (plan: BuildPlan): PlanStory[] =>
  (plan.stories ?? []).filter((s) => s.workspace?.kind !== 'workspace');

const guardrailsOf = (plan: BuildPlan): PlanRequirement[] =>
  (plan.requirements ?? []).filter((r) => r.kind === 'SAFE');

/**
 * Requirements that carry a number a reader will want to see hit.
 *
 * `NFR` and `OBS` rather than a kind of their own, because the contract has no "measure" kind:
 * non-functional requirements are where the targets live (answer rates, response times) and
 * observability requirements are where the readouts do. Anything else is prose, and prose does
 * not belong on a scoreboard.
 */
const measuredOf = (plan: BuildPlan): PlanRequirement[] =>
  (plan.requirements ?? []).filter((r) => r.kind === 'NFR' || r.kind === 'OBS');

const agentsOf = (plan: BuildPlan): PlanAgent[] => plan.agents ?? [];

/** One line per release, so the closing screen can be built without re-deriving the schedule. */
function releaseLines(plan: BuildPlan): string[] {
  return (plan.releases ?? []).map((r) => bullet(`${r.key} — ${r.name}`));
}

/**
 * The brief the builder copies into their agent. Plan-driven and PURE: the same plan gives the
 * same text, so two builders in a cohort can be compared line for line.
 *
 * Deliberately long. Every paragraph here replaces a review cycle, and the alternative to
 * spending the tokens once is spending them again on every build.
 */
export function productDemoPrompt(plan: BuildPlan): string {
  const workspaces = workspaceStories(plan);
  const headless = headlessStories(plan);
  const guardrails = guardrailsOf(plan);
  const measures = measuredOf(plan);
  const agents = agentsOf(plan);

  const lines: string[] = [];

  lines.push('## Build the product demo');
  lines.push('');
  lines.push(
    `Make a presentation that shows **${plan.project_name}** to the person paying for it. It is the `
    + 'third of this build\'s three surfaces, and the only one aimed at someone who has never read '
    + 'the plan. Build it last: it links to the other two.',
  );
  lines.push('');
  lines.push(`**What this product is:** ${formFactorLabel(plan.form_factor)}.`);
  lines.push('');

  lines.push('### What it must open on');
  lines.push('');
  lines.push(
    'The product. Not the schedule, not the team, not the Command Center. The first screen says '
    + 'what is being built, for whom, and what it will be like to use. A reader who stops after '
    + 'one screen should still know what they are getting.',
  );
  lines.push('');

  lines.push('### The screens to show');
  lines.push('');
  if (workspaces.length) {
    lines.push('One walkthrough for each place a person works:');
    workspaces.forEach((s) => lines.push(bullet(`${s.id} — ${s.title}`)));
  } else {
    lines.push(
      'This plan has no workspace stories, so say plainly that the product has no screen of its '
      + 'own and show what it does instead. Do not invent a screen to have something to draw.',
    );
  }
  lines.push('');
  if (headless.length) {
    lines.push(
      `${headless.length} of this plan's stories run with no screen at all. Show them as what they `
      + 'are — work that happens whether anyone is at a desk or not — rather than leaving them out '
      + 'because they are harder to draw. They are usually the reason the numbers move.',
    );
    lines.push('');
  }

  lines.push('### What every claim has to carry');
  lines.push('');
  lines.push(
    `Every statement traces to ${PLAN_FILE_PATH}: a requirement id, a story id, an agent name or a `
    + 'guardrail. Write the id on the screen. If something cannot be traced, either cut it or mark '
    + 'it as your reading rather than the client\'s decision.',
  );
  lines.push('');
  if (measures.length) {
    lines.push('The numbers this plan promises, and which must appear with their ids:');
    measures.forEach((r) => lines.push(bullet(`${r.id} — ${r.statement}`)));
    lines.push('');
    lines.push(
      '**A number nothing has measured is shown as not measured.** Never as zero, never as a '
      + 'rounded guess, never as a full progress bar waiting to be filled in. A reader cannot tell '
      + 'an honest zero from an unknown one, so the page has to.',
    );
    lines.push('');
  }
  if (guardrails.length) {
    lines.push('The rules the product enforces, stated in the client\'s own terms:');
    guardrails.forEach((r) => lines.push(bullet(`${r.id} — ${r.statement}`)));
    lines.push('');
  }
  if (agents.length) {
    lines.push(
      `Name the ${agents.length} agents where they do the work, and say which decisions still wait `
      + 'for a person. A demo that hides the approval gate is a demo of a different, unsafe system.',
    );
    lines.push('');
  }

  lines.push('### Branding, and the line not to cross');
  lines.push('');
  lines.push(
    'Use the client\'s own colors INSIDE the product you are showing — their screens should look '
    + 'like theirs. Everything around the product is Colaberry chrome: our wordmark, our type, our '
    + 'surface. **Never use the client\'s logo, and never embed an image of one.** The presentation '
    + 'should read as ours, showing something that will become theirs. A page wearing their logo '
    + 'reads as a forgery, whatever the intent.',
  );
  lines.push('');
  lines.push(
    'The simplest way to hold that line is to ship zero `<img>` elements: draw everything in inline '
    + 'SVG. Then there is no file that could be a logo.',
  );
  lines.push('');

  lines.push('### Printing');
  lines.push('');
  lines.push(
    'This gets sent as a PDF, so printing is a feature, not an afterthought. Two things break it, '
    + 'and both have shipped before:',
  );
  lines.push('');
  lines.push(bullet(
    'Declare the page size in INCHES, not pixels: `@page { size: 13.333in 7.5in; margin: 0 }`. A '
    + 'pixel size larger than any real paper is discarded, and the browser falls back to portrait '
    + 'Letter and rotates every slide sideways.',
  ));
  lines.push(bullet(
    'The print engine does NOT lay the page out at the paper\'s width — measured at under 900 CSS '
    + 'pixels for a 13.333in page, then scaled up to the sheet. Every responsive breakpoint fires '
    + 'while printing, so a three-column slide silently becomes one column. Re-assert the screen\'s '
    + 'own grid inside `@media print`.',
  ));
  lines.push('');
  lines.push(
    'Check it by looking at the printed pages, not at the page in a browser. They are not the same '
    + 'thing, which is the point.',
  );
  lines.push('');

  lines.push('### The other two surfaces');
  lines.push('');
  lines.push(
    `Link to \`${COMMAND_CENTER_ENTRY_PATH}\` and \`${CONNECTED_DEMO_ENTRY_PATH}\`, each opening in a `
    + 'new tab, and say in one line what is inside each. Do not copy their content in. Three surfaces, '
    + 'one build, no duplication: if a reader can get the same thing from two of them, one of them is '
    + 'wrong.',
  );
  lines.push('');

  lines.push('### How it ends');
  lines.push('');
  const rel = releaseLines(plan);
  if (rel.length) {
    lines.push('Close on what happens next, built from this plan\'s own releases:');
    rel.forEach((l) => lines.push(l));
    lines.push('');
  }
  lines.push(
    'Then one next step the reader can actually take. Every action on that screen needs a working '
    + 'destination: an action with no destination is worse than no action, because it reads as '
    + 'broken rather than as pending. If a link does not exist yet, say what it will be and who '
    + 'sends it, in a sentence.',
  );
  lines.push('');

  lines.push('### Done means');
  lines.push('');
  PRODUCT_DEMO_ACCEPTANCE.forEach((a) => lines.push(bullet(a)));
  lines.push('');
  return lines.join('\n');
}

/** `docs/stories/STORY-950.md`. Same header shape as the other two story docs. */
export function productDemoStoryDoc(plan: BuildPlan): string {
  return [
    `# ${PRODUCT_DEMO_STORY_ID} — Build your product demo`,
    '',
    PRODUCT_DEMO_NARRATIVE,
    '',
    '**Release:** ahead of the plan — after the Command Center and the connected demo, before your own stories',
    '**Owner:** you, with Claude Code',
    '**Blocked by:** STORY-000 and STORY-900 — this presentation links to both and must not restate them',
    '',
    '## The requirement this satisfies',
    '',
    'None of yours, and that is deliberate. Like the Command Center and the connected demo, this is',
    'not part of your system. The Command Center is the window onto how it gets built; the connected',
    'demo is the picture of it running; this is the explanation of what it is. It has no row in',
    '`docs/TRACEABILITY.md`.',
    '',
    productDemoPrompt(plan),
  ].join('\n');
}

/** Both task columns from ONE call, the rule `commandCenterTaskColumns.ts` exists to enforce. */
export function productDemoTaskColumns(plan: BuildPlan): {
  story_id: string; title: string; narrative: string; build: string; acceptance: string[];
} {
  return {
    story_id: PRODUCT_DEMO_STORY_ID,
    title: PRODUCT_DEMO_TITLE,
    narrative: PRODUCT_DEMO_NARRATIVE,
    build: productDemoPrompt(plan),
    acceptance: [...PRODUCT_DEMO_ACCEPTANCE],
  };
}
