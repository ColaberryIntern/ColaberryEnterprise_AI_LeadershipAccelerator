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
import { formFactorLabel, isFormFactorDecided } from './planFormFactor';
import { describeSurfaces, headlessStories, workspaceStories } from './planSurfaces';
import {
  ENTERPRISE_ACCENT, ENTERPRISE_ACCENT_DARK, ENTERPRISE_LOCKUP_CSS, ENTERPRISE_LOCKUP_HTML,
} from './colaberryMark';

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
  `Given the product demo, when ${PRODUCT_DEMO_ENTRY_PATH} is opened, then its first screen names what is being built — the recorded kind of digital asset when the plan has one, otherwise the surfaces the plan itself describes, marked as read from the plan rather than agreed — says who it is for, and shows the build schedule nowhere before it.`,
  `Given the places a person works, when ${PRODUCT_DEMO_ENTRY_PATH} is open, then every workspace in the plan is drawn as a screen, each is reachable in one click from any other through named navigation of its own, and stepping through slides is not the only way to reach one.`,
  `Given ${PRODUCT_DEMO_ENTRY_PATH}, when it is saved anywhere, then it is one self-contained file that opens with no server, no build step and no network, and contains no <img> element.`,
  `Given ${PLAN_FILE_PATH}, when any claim is made in the presentation, then it names the requirement, story, agent or guardrail id it comes from, and a number nothing has measured is shown as not measured rather than as zero.`,
  'Given the client\'s brand, when their colors are used, then they appear only inside the product being shown, the surrounding page carries Colaberry chrome, and the client\'s logo appears nowhere.',
  'Given the Colaberry mark, when the page shows one, then it is the lockup geometry the brief supplies, unaltered, and no other mark stands beside the Colaberry name.',
  `Given the presentation, when it is printed or saved as PDF, then every slide prints to exactly one page in landscape with nothing cut off, and the layout matches the screen rather than collapsing to one column.`,
  `Given the other two surfaces, when the presentation is read, then it carries one screen for the Command Center and one for the operating demo, each saying in client terms what that surface is and why they would open it, each linking ${COMMAND_CENTER_ENTRY_PATH} or ${CONNECTED_DEMO_ENTRY_PATH} in a new tab, and reproducing neither.`,
  'Given the last screen, when it is reached, then it names one next step the reader can take, and offers no action that has no working destination.',
  'Trust — nothing in the presentation is presented as built, measured or agreed unless the plan says it is.',
] as const;

export function productDemoStorySeed(): { id: string; release: null; acceptance: string[] } {
  return { id: PRODUCT_DEMO_STORY_ID, release: null, acceptance: [...PRODUCT_DEMO_ACCEPTANCE] };
}

const bullet = (s: string): string => `- ${s}`;

/* `workspaceStories` and `headlessStories` moved to `planSurfaces.ts` (2026-12-13), beside the
 * derivation that depends on them. They are imported above, not redefined: two copies of the
 * headless rule would be free to drift, and that rule is the easy one to get wrong. */

/**
 * The DISTINCT PLACES a person works, with the stories that happen in each.
 *
 * WHY THIS IS NOT `workspaceStories`. A story is a unit of work; a workspace is a screen. They
 * are not the same count and nothing made that clear. On 2026-12-12 an enterprise build's brief
 * listed 14 story titles under "one walkthrough for each place a person works" for a plan with
 * five actual screens, and the runner reasonably read that as fourteen things to narrate rather
 * than five places to draw. The deck it produced mentioned three of the five screens zero times,
 * and a reader could not move between any of them. Ali: "It didn't allow me to see and play
 * with it."
 *
 * Grouping by `workspace.ref` is what turns a work list back into a screen list. Insertion order
 * is kept, so the first screen a reader meets is the one the earliest story happens in, which is
 * almost always where the work starts.
 */
function workspacePlaces(plan: BuildPlan): { ref: string; stories: PlanStory[] }[] {
  const byRef = new Map<string, PlanStory[]>();
  for (const s of workspaceStories(plan)) {
    const ref = (s.workspace?.ref ?? '').trim() || 'Unnamed workspace';
    const at = byRef.get(ref);
    if (at) at.push(s); else byRef.set(ref, [s]);
  }
  return [...byRef.entries()].map(([ref, stories]) => ({ ref, stories }));
}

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
  const places = workspacePlaces(plan);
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
  /*
   * WHAT IT IS, said twice: as a fact, and as an instruction to put that fact on the page.
   *
   * The line below used to be the whole of it, and on 2026-12-12 it rendered as
   * "**What this product is:** Not established." - true, because the plan carried no
   * `form_factor`, and faithfully ignored, because nothing told the runner to print it. The deck
   * then described a "system" eighteen slides long without once saying it was a web application
   * someone opens in a browser. Ali: "It never specified exactly what it was building for me."
   *
   * So the decided and the undecided cases both get an explicit instruction, and the undecided
   * one is the more important of the two: a page that says the asset type has not been settled
   * is a page that gets the question asked. A page that says nothing gets it missed.
   */
  const assetLabel = formFactorLabel(plan.form_factor);
  const assetDecided = isFormFactorDecided(plan.form_factor);
  const described = describeSurfaces(plan);
  lines.push(`**What this product is:** ${assetLabel}.`);
  lines.push('');
  if (assetDecided) {
    lines.push(
      `**Put that on the first screen, in those words.** "${assetLabel}" is the single fact the `
      + 'reader most needs and the one a presentation about workflow most easily omits. Say what '
      + 'they will open and on what, in a sentence a person could repeat to a colleague.',
    );
    if (plan.form_factor?.note) lines.push(`The plan adds: ${plan.form_factor.note}`);
  } else if (described) {
    /*
     * The plan did not record a kind, but it DESCRIBES one. Saying only "not established" was
     * technically honest and practically useless: Kahn Mechanical's plan names seven dashboards
     * and one headless job, and the deck built from it still told the client nothing about what
     * they were getting. Ali: "This doesn't show what we are building for them."
     *
     * So name what the plan describes, and label it as read from the plan rather than decided.
     * Those are different claims and the deck must not merge them.
     */
    lines.push(
      `**Read from the plan itself: ${described}.** Put that on the first screen, in a sentence a `
      + 'person could repeat to a colleague. Say what they open and where the no-screen work '
      + 'happens, so a reader who stops after one screen still knows what they are buying.',
    );
    lines.push('');
    /*
     * WHY THE NEXT LINE HAS TWO FORMS. An ABSENT `form_factor` and an explicit `undecided` are
     * different facts and must not be told to a client as one. Absent means nobody was ever
     * asked - true of all 167 plans published before the field existed. `undecided` means someone
     * looked and deliberately left it open, which is a real answer the vocabulary provides on
     * purpose. Saying "never recorded" about a deliberate decision would misreport our own work.
     */
    lines.push(
      plan.form_factor
        ? '**And say, in one short line, that the kind of asset was looked at and deliberately '
          + 'left open, so this is read from the plan rather than agreed.**'
        : '**And say, in one short line, that the kind of asset was never formally recorded, so '
          + 'this is read from the plan rather than agreed.**',
    );
    lines.push('');
    lines.push(
      'Either way: do NOT present it as settled, and do NOT upgrade it to a device or a platform '
      + 'the plan never named - no phones, no app stores, no browser extensions unless the plan '
      + 'says so. Read, then say what you read.',
    );
  } else {
    lines.push(
      '**Say that plainly on the first screen: the kind of asset has not been settled yet.** Do '
      + 'NOT quietly leave it out, and do NOT decide it yourself to fill the gap. A reader who is '
      + 'told it is still open can ask; a reader who is told nothing leaves believing they were '
      + 'shown the answer. Write one line naming it as the next thing to agree.',
    );
  }
  lines.push('');

  lines.push('### What it must open on');
  lines.push('');
  lines.push(
    'The product. Not the schedule, not the team, not the Command Center. The first screen says '
    + 'what is being built, for whom, and what it will be like to use. A reader who stops after '
    + 'one screen should still know what they are getting.',
  );
  lines.push('');

  lines.push('### The screens to show, and moving between them');
  lines.push('');
  if (places.length) {
    lines.push(
      `This product has **${places.length} ${places.length === 1 ? 'screen' : 'screens'}**, one `
      + 'per place a person works. Draw each one, and let the reader MOVE BETWEEN THEM:',
    );
    lines.push('');
    places.forEach((p) => {
      const n = p.stories.length;
      const what = n === 1 ? 'the story that happens here' : `the ${n} stories that happen here`;
      lines.push(bullet(`**${p.ref}** - ${what}:`));
      p.stories.forEach((s) => lines.push(`  - ${s.id} — ${s.title}`));
    });
    lines.push('');
    lines.push(
      'A reader must be able to pick a screen and look at it. Give the screens their own '
      + 'navigation inside the presentation: a row of named tabs or a sidebar listing all '
      + `${places.length}, where clicking one shows that screen. Back and Next through slides is `
      + 'not that, and on its own it is what makes a deck feel like a document rather than a '
      + 'product. Every screen in the list above has to be reachable in one click from any other.',
    );
    lines.push('');
    lines.push(
      'Each screen is a drawn approximation of the real thing, not a box with its name in it: '
      + 'the controls a person would use, filled with the sample data the demo spec already '
      + 'carries, and an indication of what changes when they act. Label the sample data as '
      + 'sample, once, where it cannot be missed.',
    );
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

  /*
   * THE MARK, SUPPLIED RATHER THAN NAMED.
   *
   * The paragraph above asked for "our wordmark" and the briefs gave the runner no way to obtain
   * one. On 2026-12-12 it did the only thing that instruction permits: it invented a mark, an arc
   * glyph in the accent color beside the words "Colaberry Enterprise", and shipped it on a page
   * meant for a paying client. Ali: "it's using incorrect logos on the Colaberry Enterprise
   * branding."
   *
   * Asking more firmly would change nothing. A brief that demands an asset it does not carry is
   * answered with a forgery every time, because forging is the only available compliance. So the
   * geometry travels in the brief, verbatim, and `checkProductDemo` refuses a page that does not
   * contain it.
   */
  lines.push('**Our mark is given to you below. Use it exactly, and draw no other mark.**');
  lines.push('');
  lines.push('```html');
  lines.push(ENTERPRISE_LOCKUP_HTML);
  lines.push('```');
  lines.push('');
  lines.push('```css');
  lines.push(ENTERPRISE_LOCKUP_CSS);
  lines.push('```');
  lines.push('');
  lines.push(
    `Paste both blocks in and put the lockup in the page header. The accent is \`${ENTERPRISE_ACCENT}\` `
    + `on light ground and \`${ENTERPRISE_ACCENT_DARK}\` on dark; the mark takes it from \`currentColor\`, `
    + 'so it needs no second copy. Keep it horizontal, at least 120px wide, the mark at least 16px, '
    + 'and never stretch, rotate or add effects to it.',
  );
  lines.push('');
  lines.push(
    '**Do not draw a Colaberry mark of your own, and do not approximate this one from memory.** '
    + 'There is exactly one correct shape and it is in the block above. A page that carries a '
    + 'different glyph beside our name is claiming a brand it does not have, which is the same '
    + 'defect as wearing the client\'s logo. The platform checks for this one and refuses a '
    + 'product demo without it.',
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

  /*
   * ONE SCREEN EACH, not one line each.
   *
   * This section used to say "say in one line what is inside each", and a line is what the runner
   * gave: Kahn Mechanical's deck carried a single `../demo/` href and the words "Command Center"
   * zero times. Ali, on reading it: "Doesn't have a slide for command center etc..."
   *
   * A link is navigation. A screen is an explanation, and these two surfaces need explaining,
   * because a client has no idea what either is. Written for THEM, not for us: the Command Center
   * is how they watch it being built, the operating demo is what it looks like running. Neither
   * screen reproduces the surface it describes - a reader who can get the same thing from two
   * screens makes one of them pointless.
   */
  lines.push('### The other two surfaces: one screen each');
  lines.push('');
  lines.push(
    '**Two screens, one for each, placed after the product and before the close.** Not a line, not '
    + 'a footnote, not a link on its own: a reader who has never seen either has to finish each '
    + 'screen knowing what it is and why they would open it.',
  );
  lines.push('');
  lines.push(
    `**Screen: the Command Center.** Link \`${COMMAND_CENTER_ENTRY_PATH}\`, opening in a new tab. `
    + 'Say what it is in their words, not ours: the place they watch this being built - what is '
    + 'done, what is in progress, who is doing it, and when each release lands. Name two or three '
    + 'things they can actually look up in it. The point for a client is that nothing about the '
    + 'build is hidden from them, so say that rather than listing our process.',
  );
  lines.push('');
  lines.push(
    `**Screen: the operating demo.** Link \`${CONNECTED_DEMO_ENTRY_PATH}\`, opening in a new tab. `
    + 'Say what it is: the same product running on recorded data, so they can watch a real morning '
    + 'go through it - work arriving, the agents handling what they are allowed to handle, and the '
    + 'moments a person is asked to decide. The point for a client is that they can satisfy '
    + 'themselves the automation behaves before it touches a live customer.',
  );
  lines.push('');
  lines.push(
    'Do not copy either surface\'s content into this one. Three surfaces, one build, no '
    + 'duplication: if a reader can get the same thing from two of them, one of them is wrong.',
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
