/**
 * STORY-000 as ONE story that builds all three surfaces.
 *
 * ── WHAT CHANGED AND WHY ─────────────────────────────────────────────────────
 *
 * Until now the three surfaces were three board rows: STORY-000 for the
 * Command Center, STORY-900 for the operating demo, STORY-950 for the product
 * demo. Ali's instruction on 11 December 2026 was that STORY-000 is the one
 * story that builds all three — "that will build your Command Center, your
 * Customer and Mgmt Demo".
 *
 * So this module composes the three surfaces into the single set of columns
 * STORY-000 carries. It does not re-author any of their content: the titles,
 * narratives, criteria and prompts come from the three story modules
 * unchanged, which is what keeps the one-row shape and the three-row shape
 * describing the same work rather than drifting into two definitions of it.
 *
 * ── WHY IT IS A NEW MODULE RATHER THAN NEW CODE IN commandCenterStory.ts ─────
 *
 * That file is ~1,220 lines against a 500-line hard ceiling, grandfathered
 * only until the next change touches it, at which point CLAUDE.md requires a
 * split before new code goes in. This is that split taken one piece at a time,
 * and it matches the shape `commandCenterTaskColumns`, `progressContract` and
 * `commandCenterLocation` already use. Imports run one way only, so there is
 * no cycle.
 *
 * ── WHY IT IS BEHIND A FLAG, AND WHY THAT IS NOT TIMIDITY ────────────────────
 *
 * 82 projects already carry a STORY-000 row and 37 of them are marked
 * complete. STORY-000's prompt and criteria are compared against the stored
 * row by `commandCenterColumnDrift`, and the backfill rewrites any row that
 * drifts. Changing the constants unconditionally would therefore not just
 * change new builds — it would report drift on all 82 and rewrite the prompt
 * under 37 students who have already finished the work described by the old
 * one. Ali's instruction was "moving forward". The flag is how "moving
 * forward" is expressed in code that a backfill also reads.
 *
 * The 10 existing STORY-900 rows are deliberately left alone. See
 * `materializeTasks` — when this mode is on, the STORY-900 and STORY-950
 * blocks create nothing new, and rows that already exist are simply never
 * visited again. No migration, no deletion, and nobody loses a completion.
 *
 * PURE. No I/O, no database, no Sequelize.
 */
import type { BuildPlan } from './planContract';
import { PROGRESS_SCHEMA_VERSION } from './verification/progressContract';
import type { Schedule } from './buildSchedule';
import {
  COMMAND_CENTER_ACCEPTANCE,
  COMMAND_CENTER_NARRATIVE,
  COMMAND_CENTER_STORY_ID,
  commandCenterPrompt,
} from './commandCenterStory';
import {
  CONNECTED_DEMO_ACCEPTANCE,
  CONNECTED_DEMO_ENTRY_PATH,
  CONNECTED_DEMO_STORY_ID,
  connectedDemoPrompt,
} from './connectedDemoStory';
import {
  PRODUCT_DEMO_ACCEPTANCE,
  PRODUCT_DEMO_ENTRY_PATH,
  PRODUCT_DEMO_STORY_ID,
  productDemoPrompt,
} from './productDemoStory';

const COMMAND_CENTER_ENTRY_PATH = 'command-center/index.html';

/**
 * The board title. Names all three so a student reading only their task list
 * is not surprised by two thirds of the work.
 */
export const THREE_SURFACE_TITLE =
  'STORY-000 · Build your Command Center and both demos';

/**
 * One narrative covering all three, in the same voice as the plan's own.
 *
 * It names the AUDIENCE of each surface rather than its filename, because the
 * reason these are three artifacts and not one page is that three different
 * people need three different things from the same project.
 */
export const THREE_SURFACE_NARRATIVE =
  'As a builder, I want three surfaces onto the same project — a presentation that shows a '
  + 'client the product we are building for them, a Command Center that shows me what I am '
  + 'building and how far along it is, and an operating demo that shows how the finished '
  + 'system is run — so that the client, I and whoever runs it afterwards can each see the '
  + 'same project from where they stand.';

/**
 * The three surfaces, in the order they must be BUILT.
 *
 * This is not the order they are SHOWN in. The Command Center is built first
 * because it authors `command-center/data-model.json`, which the operating
 * demo's sample data takes its shape from; the product demo is built last
 * because it links out to the other two and cannot link to what does not
 * exist. When the three are presented to a client the product demo leads,
 * because what they are getting is what they came to see.
 *
 * Conflating those two orders is what produced a deck that opened with the
 * build schedule and buried the product, so both are stated here rather than
 * left for a reader to infer.
 */
export const SURFACE_BUILD_ORDER = [
  {
    story_id: COMMAND_CENTER_STORY_ID,
    label: 'Command Center',
    audience: 'you, the builder',
    entry: COMMAND_CENTER_ENTRY_PATH,
    why_here: 'authors the data model the operating demo is shaped from',
  },
  {
    story_id: CONNECTED_DEMO_STORY_ID,
    label: 'operating demo',
    audience: 'whoever runs the system after it ships',
    entry: CONNECTED_DEMO_ENTRY_PATH,
    why_here: 'needs the Command Center\'s data model to fill its screens',
  },
  {
    story_id: PRODUCT_DEMO_STORY_ID,
    label: 'product demo',
    audience: 'the client',
    entry: PRODUCT_DEMO_ENTRY_PATH,
    why_here: 'links out to the other two, so they must exist first',
  },
] as const;

/** The order the three are PRESENTED in, which is not the build order. */
export const SURFACE_PRESENT_ORDER = [
  PRODUCT_DEMO_STORY_ID,
  COMMAND_CENTER_STORY_ID,
  CONNECTED_DEMO_STORY_ID,
] as const;

/** Short tag prefixed to each criterion so a composed checklist stays navigable. */
const TAG: Record<string, string> = {
  [COMMAND_CENTER_STORY_ID]: 'Command Center',
  [CONNECTED_DEMO_STORY_ID]: 'Operating demo',
  [PRODUCT_DEMO_STORY_ID]: 'Product demo',
};

const tagged = (storyId: string, criteria: readonly string[]): string[] =>
  criteria.map((c) => `${TAG[storyId]} — ${c}`);

/**
 * Every criterion from all three surfaces, each tagged with the surface it
 * belongs to, in build order.
 *
 * NOTHING IS DROPPED OR SUMMARISED. Three surfaces' worth of criteria is a
 * long checklist, and the temptation is to compress it into "all three
 * surfaces work". That would lower the bar silently: each list contains its
 * own `Trust —` line, and those three lines say three different things — no
 * invented number in the Command Center, no guardrail broken by a demo row,
 * nothing in the presentation presented as agreed unless the plan says so. A
 * student can satisfy any one of them and still fail the other two.
 *
 * Returns a fresh array each call, so no caller can reach through and mutate
 * the three source constants.
 */
export function threeSurfaceAcceptance(): string[] {
  return [
    ...tagged(COMMAND_CENTER_STORY_ID, COMMAND_CENTER_ACCEPTANCE),
    ...tagged(CONNECTED_DEMO_STORY_ID, CONNECTED_DEMO_ACCEPTANCE),
    ...tagged(PRODUCT_DEMO_STORY_ID, PRODUCT_DEMO_ACCEPTANCE),
  ];
}

/**
 * The seed for `.colaberry/progress.json`.
 *
 * ONE entry rather than three, matching the one board row. `release` is null
 * because this story sits ahead of the plan's releases rather than inside one,
 * exactly as the three separate seeds did.
 */
export function threeSurfaceStorySeed(): {
  id: string;
  release: null;
  acceptance: string[];
} {
  return {
    id: COMMAND_CENTER_STORY_ID,
    release: null,
    acceptance: threeSurfaceAcceptance(),
  };
}

/**
 * What the platform WOULD have seeded, rendered so a student can paste it.
 *
 * The three-surface twin of `commandCenterProgressSeedBlock`, and it exists for
 * the same reason that one does: the platform holds `push` on a minority of
 * cohort repos, so most students never receive a seeded `progress.json` and
 * reach this story through the download bundle instead. Anything told "do not
 * retype" needs something to copy, and with the whole composed set instead of 5 the cost
 * of retyping is nearly four times what it was.
 *
 * GENERATED from `threeSurfaceAcceptance()`, never written out, so the pasteable
 * text cannot drift from the text `decideStory` matches against. Pasting the
 * criteria into a template literal here would reintroduce the exact failure the
 * surrounding machinery exists to prevent.
 *
 * ONE story entry carrying them all, matching the one board row. Three entries
 * would have the portal grading three stories a student holds one task for.
 *
 * ALL `false`, always. A copyable pre-ticked block is an instruction, and the
 * student's agent would paste 19 passing claims for three pages that do not
 * exist yet.
 *
 * Minimal by design — `schema_version`, `stories`, `id`, `criteria` and nothing
 * else, for the reason `commandCenterProgressSeedBlock` gives: every other field
 * is optional at the read boundary, and the shorter the block the likelier it is
 * pasted intact.
 *
 * PURE.
 */
export function threeSurfaceProgressSeedBlock(): string {
  return JSON.stringify(
    {
      schema_version: PROGRESS_SCHEMA_VERSION,
      stories: [
        {
          id: COMMAND_CENTER_STORY_ID,
          criteria: threeSurfaceAcceptance().map((text) => ({ text, passed: false })),
        },
      ],
    },
    null,
    2,
  );
}

const rule = (title: string): string => `\n\n## ${title}\n`;

/**
 * The header that turns three prompts into one brief.
 *
 * Without it a student reads three unrelated instructions and picks an order.
 * The order is not a preference: build the Command Center first or the
 * operating demo has no data model to take its shape from, and build the
 * product demo last or it links to files that do not exist yet.
 */
function briefHeader(): string {
  const lines: string[] = [];
  lines.push('# STORY-000 — three surfaces onto one project');
  lines.push('');
  lines.push(
    'You are building three pages from the same plan. They are not three versions of one '
    + 'page: each answers a question a different person is asking.',
  );
  lines.push('');
  for (const s of SURFACE_BUILD_ORDER) {
    lines.push(`- **${s.label}** (\`${s.entry}\`) — for ${s.audience}.`);
  }
  lines.push('');
  lines.push('**Build them in this order, and the order is a dependency, not a preference:**');
  lines.push('');
  SURFACE_BUILD_ORDER.forEach((s, i) => {
    lines.push(`${i + 1}. ${s.label} — ${s.why_here}.`);
  });
  lines.push('');
  lines.push(
    '**When you show the three to a client, the product demo goes first.** What they are '
    + 'getting is what they came to see; the build plan and the operating detail come after '
    + 'it, if they ask. Build order and presentation order are different things and mixing '
    + 'them up produces a deck that opens with a schedule.',
  );
  lines.push('');
  lines.push(
    'Each section below is the full brief for one surface. The criteria for all three are '
    + 'on this one task, tagged by surface, so finishing one of them is not finishing the task.',
  );
  return lines.join('\n');
}

/**
 * The prompt the student copies: one brief covering all three surfaces.
 *
 * The three section bodies are the UNMODIFIED output of each surface's own
 * prompt function. That is deliberate — if this file paraphrased them, the
 * one-row prompt and the three-row prompt would describe different work, and
 * the next change to a surface would update only one of them. The same
 * reasoning is why `commandCenterTaskColumns` exists at all.
 */
export function threeSurfacePrompt(
  plan: BuildPlan,
  schedule?: Schedule | null,
  opts: { projectId?: string } = {},
): string {
  return [
    briefHeader(),
    rule('Surface 1 of 3 — Command Center'),
    commandCenterPrompt(plan, schedule ?? null, opts),
    rule('Surface 2 of 3 — operating demo'),
    connectedDemoPrompt(plan),
    rule('Surface 3 of 3 — product demo'),
    productDemoPrompt(plan),
  ].join('');
}
