/**
 * platformBuild/prompts - the two briefs the platform's build runner hands to the agent. PURE.
 *
 * ## Why these wrap the student prompts instead of replacing them
 *
 * STORY-000 (`commandCenterPrompt`) and STORY-900 (`connectedDemoPrompt`) are the briefs that
 * produced the Command Centers and demos Ali reviewed on the ShiftFill runs. They carry every
 * "what good looks like" paragraph and every honesty rule. A second, platform-only brief would
 * be a weaker copy that drifts. So the platform build sends the SAME brief, preceded by one
 * block that changes only what is different about running unattended:
 *
 *   - nobody is there to answer, so it never stops to ask;
 *   - there is no remote, so no webhook, no commit, no push, no GitHub Pages;
 *   - the platform serves the result in a sandbox, so storage access is guarded and nothing
 *     loads from another origin;
 *   - only the files the platform will accept are written.
 *
 * The block says it wins where the two disagree, and it is first so it is read first.
 *
 * ## Why the file rules are this narrow
 *
 * They mirror `uploadContract.ts` exactly: the runner uploads index.html + command-center/** +
 * demo/demo-spec.json and nothing else, and only .html/.css/.js/.json/.md, because nginx's
 * static-file regex claims .svg/.png/.txt paths even under /api/ and would 404 them.
 */
import type { BuildPlan } from '../planContract';
import type { Schedule } from '../buildSchedule';
import { commandCenterPrompt } from '../commandCenterStory';
import { connectedDemoPrompt } from '../connectedDemoStory';
import { productDemoPrompt } from '../productDemoStory';
import {
  PLATFORM_BUILD_MAX_CC_BYTES, PLATFORM_BUILD_MAX_DEMO_BYTES, PLATFORM_BUILD_MAX_PRODUCT_DEMO_BYTES,
  PRODUCT_DEMO_UPLOAD_PATH,
} from './uploadContract';

/** The agent's last line when it believes it is finished. The runner checks for it. */
export const PLATFORM_BUILD_DONE = 'PLATFORM_BUILD_DONE';

const SHARED_RULES: readonly string[] = [
  'You are running unattended on the Colaberry platform build runner, not in a student\'s session. '
    + 'Nobody is watching and nobody will answer a question. The brief below was written for a '
    + 'student\'s session. Where it disagrees with this block, THIS BLOCK WINS.',
  '- Never stop to ask, confirm, or wait. Where the brief says to stop and ask, make the most '
    + 'reasonable choice the plan supports and carry on.',
  '- Do not run git, gh, curl, npm install, or anything that needs the network. There is no remote '
    + 'and no webhook. Skip every step about committing, pushing, syncing, webhooks or GitHub Pages.',
  '- The platform serves your work itself, inside a sandbox, from beside `index.html`. Keep every '
    + 'path relative. Load nothing from another origin: no CDNs, no web fonts, no external scripts.',
  '- Wrap every `localStorage` and `sessionStorage` access in try/catch.',
  '- Write only `.html`, `.css`, `.js`, `.json` or `.md` files. Draw icons and charts as inline SVG '
    + 'inside HTML or JS, never as separate image files.',
  '- Never modify anything under `.colaberry/` or `docs/`. They are inputs, and the platform '
    + 'replaces them with live data when it serves the page.',
];

/** L13.4: what the student briefs say about stories a platform-built project does not have. */
const RETIRED_RULES: readonly string[] = [
  '- This project has no STORY-000 and no STORY-900: the platform does that work, so they are not in '
    + '`docs/stories/` or `progress.json` and the totals count only the plan\'s own stories. Skip '
    + 'every instruction to read, tick, seed or commit them, and never show them, or a count '
    + '"including this Command Center", on a page.',
  '- The reader is a CLIENT on a first sales call, not a student. Show no points, cohort, term, week, '
    + 'demo-day or coursework wording anywhere, and no calendar dates: present releases as an ordered '
    + 'sequence. Where the brief asks for points or demo day, leave that element out.',
];

/** Brief 1: the Command Center. Writes `index.html` and `command-center/**` only. */
export function platformCommandCenterPrompt(
  plan: BuildPlan,
  schedule: Schedule | null,
  opts: { projectId?: string; setupRetired?: boolean } = {},
): string {
  return [
    '# PLATFORM BUILD MODE: read this block first',
    '',
    ...SHARED_RULES,
    ...(opts.setupRetired ? RETIRED_RULES : []),
    '- Build everything the brief\'s build steps describe: the root `index.html` and everything under '
      + '`command-center/`, including `command-center/data-model.json` (the demo is built from it next).',
    `- Keep \`index.html\` plus \`command-center/\` under ${Math.floor(PLATFORM_BUILD_MAX_CC_BYTES / 1000)} KB in total.`,
    '- Create no other files.',
    `- When the Command Center is complete, end with this exact line on its own: ${PLATFORM_BUILD_DONE}`,
    '',
    '---',
    '',
    commandCenterPrompt(plan, schedule ?? undefined, { projectId: opts.projectId }),
  ].join('\n');
}

/** Brief 2: the Connected Demo. Writes `demo/demo-spec.json` only; the platform hosts the engine. */
export function platformDemoPrompt(plan: BuildPlan, opts: { setupRetired?: boolean } = {}): string {
  return [
    '# PLATFORM BUILD MODE: read this block first',
    '',
    ...SHARED_RULES,
    ...(opts.setupRetired ? RETIRED_RULES : []),
    '- The Command Center is already built beside you, including `command-center/data-model.json`.',
    '- Your only output is `demo/demo-spec.json`. Start from the scaffold the brief names '
      + '(`node docs/demo-kit/scaffold-demo-spec.mjs --repo .`) and refine it as the brief describes. '
      + 'It must satisfy `docs/demo-kit/DEMO_SPEC_CONTRACT.md`.',
    /*
     * The size limit, said out loud (2026-12-04). Middlesex's demo was refused at upload at
     * 204,601 bytes against this 200,000 limit, after a $1.59 run, because this brief never
     * named the number. The limit stays (it keeps the whole upload under nginx's 1 MB body);
     * the builder now aims under it and checks the file before finishing.
     */
    `- Keep \`demo/demo-spec.json\` under ${Math.floor(PLATFORM_BUILD_MAX_DEMO_BYTES / 1000) - 20} KB. The platform refuses a demo spec over `
      + `${PLATFORM_BUILD_MAX_DEMO_BYTES.toLocaleString('en-US')} bytes and the demo is lost. Check the file size before you finish; `
      + 'if it is over, shorten sample rows and repeated text, never drop a screen.',
    '- Do not write `demo/index.html` or `demo/standalone.html`, and do not run the standalone '
      + 'builder. The platform serves its own copy of the engine around your spec.',
    /*
     * NO Command Center link on a platform-built demo. Ali's decision, 2026-11-29.
     *
     * This used to say `../index.html`, which is right inside a student's own repository and
     * wrong here: the platform serves this demo at `/api/public/demo/:token`, unauthenticated,
     * where that path resolves to `/api/public/demo/` and is neither a demo nor a project page.
     * The only correct destination for a platform-built project is the portal project page,
     * which is behind a login, so the link would send a prospect to a sign-in screen.
     *
     * A demo with no link is better than a link to a door the reader cannot open. The demo
     * already carries its own provenance in the strip: plan version and hash.
     */
    '- Do NOT set `app.command_center_href`. This demo is served on its own, to people who have '
      + 'no account, so there is no Command Center for them to open. Leave the field out.',
    /*
     * The scaffold defaults to the Colaberry TRAINING cherry, because it was written for a
     * student's capstone in their own repository. A platform build is the other audience: the
     * reader is a client on a first sales call, as the retired-setup rules above already say.
     * So the brief names the enterprise accent rather than letting a training red reach a
     * prospect. Ali's ruling, 2026-11-29.
     */
    '- Set `app.accent` to `#2E6A86`, the Colaberry Enterprise accent. The scaffold writes the '
      + 'training brand by default, and this reader is an enterprise client, not a student.',
    `- When the spec is complete and valid JSON, end with this exact line on its own: ${PLATFORM_BUILD_DONE}`,
    '',
    '---',
    '',
    connectedDemoPrompt(plan),
  ].join('\n');
}

/**
 * Brief 3: the Product Demo (STORY-950). Writes `product-demo/index.html` only. 2026-12-11.
 *
 * Ali, 11 Dec: the intake should produce "your Command Center, your Customer and Mgmt Demo".
 * Until now only a student's build had this brief; a client intake got the first two surfaces.
 *
 * Two places where the student brief has to be overruled here, and why:
 *   - Links. The student brief links `command-center/index.html` and `demo/index.html`, which is
 *     right in a repository and 404s on this surface. So the PATHS are overruled: `../demo/` and
 *     `../`. Both surfaces are linked.
 *
 *     REVERSED 2026-12-12. This bullet used to forbid the Command Center link outright, citing
 *     Ali on 29 Nov and 11 Dec that a client is shown the demo but never the Command Center. He
 *     reversed it after the first enterprise run: "yes link the command center too". The old rule
 *     also contradicted `PRODUCT_DEMO_ACCEPTANCE`, which requires BOTH links, so the platform
 *     path was shipping a page that could not satisfy its own graded criterion whichever way the
 *     rule went.
 *
 *     NOT THE SAME RULE AS THE DEMO BRIEF'S, which stays. That one forbids
 *     `app.command_center_href` because the connected demo is served at
 *     `/api/public/demo/:token`, unauthenticated, where the link resolves to nothing: a broken
 *     door, not a closed one. This page is served inside the project's own base, where
 *     `resolveServePath('')` returns the Command Center, so `../` genuinely opens it. The two
 *     decisions look alike and rest on different ground; only the audience one was Ali's to
 *     reverse.
 *   - Colors. The plan carries no brand colors for an intake, so the brief cannot ask for the
 *     client's real ones without inviting a guess. Inside the product it uses one calm palette
 *     of its own; the chrome around it is the Colaberry Enterprise blue, never the training red.
 *
 * WHAT THE FIRST ENTERPRISE RUN EXPOSED, 2026-12-12. Three defects, all of them this brief's or
 * the story brief's, none of them the runner disobeying:
 *   - The plan carried no `form_factor`, so the brief said "Not established" and nothing told the
 *     runner to print that. The deck never said what was being built. Fixed in
 *     `stagedGeneration` (the field is now asked for and carried) and in `productDemoStory`
 *     (both the decided and the undecided case now have to appear on the first screen).
 *   - The brief listed 14 story titles as "one walkthrough for each place a person works" for a
 *     plan with 5 screens, and required no interactivity beyond Back and Next. The deck mentioned
 *     three of the five screens zero times and could not be navigated. Fixed by grouping on
 *     `workspace.ref` and requiring named per-screen navigation.
 *   - The brief asked for "our wordmark" and supplied none, so the runner invented a mark and put
 *     it beside the Colaberry name. Fixed by shipping the real geometry in the brief and refusing
 *     the upload without it.
 *
 * The fourth thing Ali reported, the demo-only link, was his own earlier rule rather than a
 * defect, so it was asked rather than changed. He reversed it the same day; see the Links bullet.
 */
export function platformProductDemoPrompt(plan: BuildPlan, opts: { setupRetired?: boolean } = {}): string {
  return [
    '# PLATFORM BUILD MODE: read this block first',
    '',
    ...SHARED_RULES,
    ...(opts.setupRetired ? RETIRED_RULES : []),
    '- The Command Center and the demo are already built beside you. Read `command-center/data-model.json` '
      + 'and `demo/demo-spec.json` for the screens and sample data, so all three tell the same story.',
    `- Your only output is \`${PRODUCT_DEMO_UPLOAD_PATH}\`: ONE self-contained HTML file with its CSS and `
      + 'JavaScript inline. No other file, and no `<img>` element anywhere: draw every picture as inline SVG. '
      + 'The platform refuses a page with an `<img>` in it.',
    `- Keep it under ${Math.floor(PLATFORM_BUILD_MAX_PRODUCT_DEMO_BYTES / 1000) - 20} KB. The platform refuses a product demo over `
      + `${PLATFORM_BUILD_MAX_PRODUCT_DEMO_BYTES.toLocaleString('en-US')} bytes. Check the file size before you finish.`,
    '- Links: this page is served at `product-demo/`, beside the demo and below the Command Center. '
      + 'Link to BOTH, each in a new tab: the demo as `../demo/`, and the Command Center as `../`. '
      + 'Those are the paths that work here; the brief below names repository paths '
      + '(`command-center/index.html`, `demo/index.html`) which would 404 on this surface. Use '
      + 'these paths on the TWO SCREENS the brief requires for them, and reproduce neither surface.',
    '- The two screens for the other surfaces are REQUIRED, not optional. The brief below says what '
      + 'each must tell a client. A deck that links them without explaining them is the defect this '
      + 'rule exists to stop: on 2026-12-12 a client-facing deck carried one `../demo/` href and the '
      + 'words "Command Center" zero times.',
    '- Colors: the plan names no brand colors for this client, so do not guess theirs. Inside the product '
      + 'screens use one calm, professional palette of your own. The presentation around them is Colaberry '
      + 'Enterprise: accent `#2E6A86`, never the training red. Name the client in plain text only.',
    '- Our mark: the brief below gives you the Colaberry Enterprise lockup as inline SVG. Paste it '
      + 'in and draw no mark of your own. **The platform refuses a product demo that does not '
      + 'contain that exact geometry**, so an approximation fails the upload rather than shipping.',
    '- Present it as slides a person steps through (arrow keys and buttons), one idea per slide, with a '
      + 'slide counter. It must also print one slide per landscape page, as the brief below explains.',
    `- When the page is complete, end with this exact line on its own: ${PLATFORM_BUILD_DONE}`,
    '',
    '---',
    '',
    productDemoPrompt(plan),
  ].join('\n');
}
