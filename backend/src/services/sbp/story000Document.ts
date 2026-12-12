/**
 * `docs/stories/STORY-000.md` — the story document in the student's own repo,
 * in whichever shape their board row is in.
 *
 * ── WHY THIS MODULE EXISTS ───────────────────────────────────────────────────
 *
 * Two reasons, and they are the same reason.
 *
 * 1. `commandCenterStory.ts` is ~1,220 lines against a 500-line hard ceiling,
 *    grandfathered only until the next change touches it. CLAUDE.md requires the
 *    split before new code goes in, so the document renderer comes out here.
 *
 * 2. The three-surface shape shipped with the document left behind. STORY-000's
 *    board row carried a 64,466-character brief covering all three surfaces and
 *    every composed criterion, while `renderDocs` called the Command Center document
 *    renderer with no knowledge of the shape — so the repo document came out
 *    byte-identical to the old one-surface version, 50,177 characters about one
 *    of the three. A student reading their repo was told to build a Command
 *    Center; the platform was grading them on three surfaces.
 *
 * That is the #1490 defect class exactly: two renderings of ONE story derived
 * from different sources, one updated and one not. Non-convergent, so no amount
 * of re-running repairs it.
 *
 * ── WHY ONE RENDERER AND NOT TWO ─────────────────────────────────────────────
 *
 * The obvious fix is a second function beside the first. That reintroduces the
 * defect one level up: the next change to the document's structure — a new
 * section, a reworded warning, a different stop condition — lands in whichever
 * of the two the author happened to open. So the structure lives in ONE
 * function, `renderStory000Doc`, and the two shapes supply only their own
 * content. `commandCenterTaskColumns` exists for the same reason, and so does
 * `threeSurfaceStory` composing rather than re-authoring the three prompts.
 *
 * ── BYTE-IDENTITY IS A REQUIREMENT, NOT A NICETY ─────────────────────────────
 *
 * 82 projects already have `docs/stories/STORY-000.md` committed, and
 * `repoWriter` skips a write only when the content hash matches. A single
 * changed character in the one-surface document would commit a no-op rewrite to
 * every one of those repos. The extraction was therefore verified by rendering
 * all six option branches before and after and diffing the bytes.
 *
 * PURE. Same plan, schedule and options in, byte-identical markdown out, which
 * is what lets repoWriter's content-hash idempotency hold. The output does vary
 * with `writeAccess` — two students on different access levels get different
 * bytes, which is the point, and each student's own bytes are stable for as
 * long as their access is.
 */
import { story000TruthSection } from './story000Truth';
import type { UnderstandingItem } from '../delivery/projectUnderstanding';
import type { BuildPlan } from './planContract';
import type { Schedule } from './buildSchedule';
import { PROGRESS_FILE_PATH } from './verification/progressContract';
import type { RepoWriteAccess } from './repoConnect/connectionAccess';
import {
  COMMAND_CENTER_ACCEPTANCE,
  COMMAND_CENTER_NARRATIVE,
  COMMAND_CENTER_STORY_ID,
  commandCenterProgressSeedBlock,
  commandCenterPrompt,
} from './commandCenterStory';
import {
  SURFACE_BUILD_ORDER,
  THREE_SURFACE_NARRATIVE,
  threeSurfaceAcceptance,
  threeSurfaceProgressSeedBlock,
  threeSurfacePrompt,
} from './threeSurfaceStory';

/**
 * Options for the STORY-000 document, in either shape.
 *
 * Named for the document rather than for the Command Center because it now
 * serves both shapes. `CommandCenterDocOptions` remains exported as an alias so
 * no consumer's import breaks on the rename.
 */
export interface Story000DocOptions {
  /**
   * The confirmed truth this project was planned from, and its revision.
   *
   * OMITTED RENDERS NOTHING, deliberately. A project with no intake gets no
   * heading promising a section that is not there, which reads as a system that
   * lost something rather than one that never had it.
   */
  truth?: { items: readonly UnderstandingItem[]; revision?: number | null };
  /**
   * What the PLATFORM can do with this student's repo, as GitHub reported it —
   * `writeAccessOf(connection)` from `repoConnect/connectionAccess`.
   *
   * `'push'`      we seed `.colaberry/progress.json`, so "already seeded" is TRUE.
   * `'pull_only'` we cannot write to this repo at all. Nothing is seeded.
   * `null`        nobody ever asked GitHub. We do not know, so we may not claim.
   *
   * Omitted behaves as `null`. That default is deliberate and is the safe
   * direction: the not-seeded text is true whether or not the file happens to be
   * there ("if it is already in your repo, flip the booleans; if it is not, here
   * it is"), whereas the seeded text is false the moment we are wrong. Only a
   * caller that has positively established `push` may claim the file exists.
   *
   * Typed against `writeAccessOf`'s return rather than a boolean so that PR
   * #1618's `writeBlockReason` — which turns `null` from "assume writable" into
   * a refusal — changes nothing here: this function already refuses to make the
   * claim on an unrecorded permission.
   */
  writeAccess?: RepoWriteAccess | null;
}

/** Back-compatible alias. The options did not change, only the name of the file they live in. */
export type CommandCenterDocOptions = Story000DocOptions;

/**
 * The content that differs between the one-surface and three-surface documents.
 *
 * Everything NOT in here is structure, and structure is shared. If a field is
 * added to this interface, ask first whether the two shapes genuinely need to
 * say different things there — the whole point of the indirection is that most
 * of the document does not.
 */
interface Story000DocParts {
  /** The story id, as it appears in `progress.json` and in the prose. */
  storyId: string;
  /** The H1, without the leading `# `. */
  heading: string;
  /** The user-story narrative, one paragraph. */
  narrative: string;
  /**
   * The "requirement this satisfies" paragraph, as lines.
   *
   * Both shapes satisfy none of the student's requirements, but they explain it
   * differently: one surface is "the window onto your system", three surfaces
   * are three windows for three audiences.
   */
  satisfies: string[];
  /** Optional block naming the surfaces and their build order. Empty for one surface. */
  surfaceIndex: string[];
  /** The graded criteria, verbatim — the same constant the verifier matches against. */
  acceptance: readonly string[];
  /** The pasteable `progress.json` block, generated from `acceptance`. */
  seedBlock: string;
  /** The full build brief. */
  prompt: string;
}

/**
 * The "opening this file cold" section, told truthfully for THIS student.
 *
 * The two branches differ in what they claim about the repo, never in what they
 * ask of the agent: tick only what genuinely passes, use the platform's exact
 * wording, do not paraphrase. The pull-only branch just has to hand over the
 * wording instead of pointing at it.
 */
function coldOpenSection(
  writeAccess: RepoWriteAccess | null,
  parts: Pick<Story000DocParts, 'storyId' | 'seedBlock'>,
): string[] {
  if (writeAccess === 'push') {
    return [
      'Everything you need is here. The full build brief is below, and your',
      'acceptance criteria are **already seeded** in `.colaberry/progress.json` under',
      `\`${parts.storyId}\` with \`"passed": false\` — the platform has push access to`,
      'this repo and writes that file on every sync.',
      '',
      '**Do not retype the criteria.** Find the story by its `id`, flip `passed` to `true`',
      'on each line that is genuinely true, and leave the rest `false`. Retyping is how the',
      'text drifts — a rewritten dash or a changed full stop makes a claim the platform',
      'cannot match, and the story stays unverified with your work already done. Step 3',
      'below has the exact procedure.',
    ];
  }

  // Everything that is not a confirmed `push`. The lead sentence names which of
  // the two it is, because "we cannot" and "we never checked" are different
  // facts and a student is entitled to the accurate one.
  const lead = writeAccess === 'pull_only'
    ? [
      'Everything you need is here, including the criteria themselves — which matters,',
      'because **the platform cannot write to this repo.** It has read access only, which is',
      `a perfectly good choice; it just means nothing seeded \`${PROGRESS_FILE_PATH}\` for you.`,
    ]
    : [
      'Everything you need is here, including the criteria themselves. **The platform has not',
      'confirmed it can write to this repo**, so do not assume anything put',
      `\`${PROGRESS_FILE_PATH}\` there for you — check, and if it is missing, create it.`,
    ];

  return [
    ...lead,
    '',
    `**Do not retype the criteria — copy them.** If \`${PROGRESS_FILE_PATH}\` is already in`,
    `your repo with a \`${parts.storyId}\` entry, leave its \`text\` values exactly as`,
    'they are and flip `passed` to `true` only on the lines that are genuinely true. Otherwise',
    'use the block below **verbatim**: it is generated from the same constant the platform',
    'grades against, so a character-for-character copy matches and anything you reword does not.',
    '',
    `If the file exists but has no \`${parts.storyId}\` entry, paste only the object`,
    'from the `stories` array into the `stories` array already there. **Do not overwrite a',
    'progress file that has your other stories in it.**',
    '',
    '```json',
    parts.seedBlock,
    '```',
    '',
    'Every line starts `false`, which is correct rather than unfinished. Flip one to `true`',
    'only when it is genuinely true in this repo today. Step 3 below has the exact procedure.',
    '',
    '**A paraphrase is not a claim.** The platform matches your `text` against the plan\'s',
    'wording and ignores anything that does not match, so a criterion you rewrote in your own',
    'words counts for nothing however true it is — and until now it did that silently.',
  ];
}

/**
 * The document, assembled. The ONE place its structure is decided.
 *
 * WHY THE DOC EXISTS AT ALL. STORY-000 is kept out of `plan.stories` on purpose
 * (gate, XP divisor, materialize ordering), and `renderDocs` iterates
 * `plan.stories` — so this one story was never rendered into any repo. Its
 * prompt lived only on `student_tasks.build`, i.e. the portal. A student's
 * Claude Code session with no chat history therefore had NO local reference for
 * the one story every student builds first: asked to "follow Step 3", it
 * correctly answered that `.colaberry/` held only `connect.txt` and nothing in
 * the repo mentioned progress.json. It then made no claims at all, and
 * verification returned zero of three with an empty `rejected_claims` — the
 * claims were never made.
 *
 * Every other story is a boolean to flip. This makes STORY-000 one too.
 *
 * Deliberately the FULL prompt, not a summary: this is the one story a student
 * runs before they have any of their own code, so the file has to carry the
 * whole picture on its own. It is the same text the portal shows, from the same
 * functions, so the two cannot drift.
 *
 * ── IT MUST BE TRUE FOR THE STUDENT READING IT ──────────────────────────────
 *
 * The cold-open section used to state flatly that the criteria were "already
 * seeded" in `.colaberry/progress.json`. That was true for one student in
 * thirteen — the only repo the platform holds `push` on. For the other twelve it
 * described a file that had never been written, and an agent that is told not to
 * retype and then finds nothing to copy writes the criteria out itself. It is
 * the sentence that caused the drift it warned about.
 *
 * `opts.writeAccess` is therefore not decoration. Callers pass what GitHub
 * actually reported; the seeded claim is made only on a confirmed `push` and the
 * criteria are handed over in full otherwise. See `Story000DocOptions`.
 */
function renderStory000Doc(parts: Story000DocParts, opts: Story000DocOptions): string {
  const truthSection = opts.truth
    ? story000TruthSection({ items: opts.truth.items, revision: opts.truth.revision ?? null })
    : [];

  return [
    `# ${parts.heading}`,
    '',
    parts.narrative,
    '',
    '**Release:** ahead of the plan — this is day one, before your own stories',
    '**Owner:** you, with Claude Code',
    '**Blocked by:** nothing — this is the first thing you build',
    '',
    ...parts.surfaceIndex,
    // Before the mechanics. A student opening this cold should see what the
    // platform thinks their project IS - and what it admits it does not know -
    // before being told how to build the window onto it.
    ...truthSection,
    ...(truthSection.length ? ['---', ''] : []),
    '## The requirement this satisfies',
    '',
    ...parts.satisfies,
    '',
    '## If you are Claude Code opening this file cold',
    '',
    ...coldOpenSection(opts.writeAccess ?? null, parts),
    '',
    '**If this repo already has some of the Command Center in it, do not start over.**',
    'Step 2a below takes stock before anything is written and Step 2b repairs in place;',
    // "the seeded story" was the old wording, and it asserted the seeding this
    // change exists to stop asserting. `commandCenterStory.repair.test.ts` reads
    // the "fewer lines"/"predates" sentence as ONE line, so the rewording stays
    // on the line above it rather than reflowing the pair apart.
    `work that is already right is kept, not replaced. And if this story's entry in \`${PROGRESS_FILE_PATH}\` carries`,
    'fewer lines than the acceptance list at the foot of this file, this build predates a',
    `criterion that has since been added — there are ${parts.acceptance.length} now.`,
    'Copy the missing line in with `"passed": false` and earn it; do not tick it to make',
    'the two lists the same length.',
    '',
    '---',
    '',
    parts.prompt,
    '',
    '## Acceptance — your stop condition',
    '',
    // The old copy asserted these lines were "already in .colaberry/progress.json
    // word for word", which is the same false claim as the cold open and had the
    // same effect one section lower. What is actually true of every student is
    // that THIS list is the graded wording — so that is what it now says, and it
    // points at the file rather than vouching for its contents.
    'These are the exact lines the platform checks, character for character. Tick a box',
    'here as it genuinely passes, and set the matching `passed` flag in',
    `\`${PROGRESS_FILE_PATH}\` — the JSON is what the platform reads, this list is for you.`,
    'If a `text` value in that file does not match its line here, the platform ignores it',
    'and the story cannot verify; make the JSON match this list rather than the other way',
    'round.',
    '',
    ...parts.acceptance.map((a) => `- [ ] ${a}`),
    '',
    'When every box above is ticked **and** a commit names the story, the platform',
    'confirms it on its own — within about ten seconds if you did Step 1.',
    '',
  ].join('\n');
}

/**
 * The one-surface document: Command Center only.
 *
 * Byte-identical to what this renderer produced before the split, for every
 * combination of `writeAccess` and `truth`. Verified by diffing all six branches
 * either side of the extraction, because 82 repos hold the current bytes and
 * repoWriter skips a write only on a content-hash match.
 */
export function commandCenterStoryDoc(
  plan: BuildPlan,
  schedule?: Schedule | null,
  opts: Story000DocOptions = {},
): string {
  return renderStory000Doc(
    {
      storyId: COMMAND_CENTER_STORY_ID,
      heading: `${COMMAND_CENTER_STORY_ID} — Build your Command Center`,
      narrative: COMMAND_CENTER_NARRATIVE,
      satisfies: [
        'None of yours, and that is deliberate. The Command Center is the window onto your',
        'system rather than a part of it, so it fulfils no requirement in',
        '`docs/REQUIREMENTS.md` and has no row in `docs/TRACEABILITY.md`. Everything it',
        'displays is read out of your own plan.',
      ],
      surfaceIndex: [],
      acceptance: COMMAND_CENTER_ACCEPTANCE,
      seedBlock: commandCenterProgressSeedBlock(),
      prompt: commandCenterPrompt(plan, schedule),
    },
    opts,
  );
}

/**
 * The block that tells a student their one task is three artifacts.
 *
 * It is the first thing after the narrative, ahead of the truth section and
 * everything mechanical, because the single most expensive misreading of this
 * document is "build the Command Center" — which is what the document said in
 * full until this module existed. The entry paths are named here, not just in
 * the brief 60,000 characters below, so a student who reads the top of the file
 * and nothing else still knows there are three files to produce.
 *
 * Build order and presentation order are both stated. Conflating them is what
 * produced a client deck that opened with a build schedule.
 */
function threeSurfaceIndex(): string[] {
  const lines = [
    '## The three surfaces this one story builds',
    '',
    'One task, three pages, because three different people need three different things',
    'from the same project. Finishing one of them is not finishing this story.',
    '',
  ];
  for (const s of SURFACE_BUILD_ORDER) {
    lines.push(`- **${s.label}** — \`${s.entry}\`, for ${s.audience}.`);
  }
  lines.push('');
  lines.push('**Build them in this order, and the order is a dependency, not a preference:**');
  lines.push('');
  SURFACE_BUILD_ORDER.forEach((s, i) => {
    lines.push(`${i + 1}. ${s.label} — ${s.why_here}.`);
  });
  lines.push('');
  lines.push(
    '**When you show the three to a client, the product demo goes first.** What they are',
  );
  lines.push(
    'getting is what they came to see; the build plan and the operating detail come after it,',
  );
  lines.push(
    'if they ask. Build order and presentation order are different things.',
  );
  lines.push('');
  lines.push('---');
  lines.push('');
  return lines;
}

/**
 * The three-surface document: Command Center, operating demo and product demo.
 *
 * Same structure as the one-surface document, carrying the composed brief and
 * all of the criteria rather than a third of them. Nothing here re-authors any
 * surface's content: the narrative, prompt, criteria and seed all come from
 * `threeSurfaceStory`, which in turn composes the three story modules unchanged.
 */
export function threeSurfaceStoryDoc(
  plan: BuildPlan,
  schedule?: Schedule | null,
  opts: Story000DocOptions = {},
): string {
  return renderStory000Doc(
    {
      storyId: COMMAND_CENTER_STORY_ID,
      heading: `${COMMAND_CENTER_STORY_ID} — Build your Command Center and both demos`,
      narrative: THREE_SURFACE_NARRATIVE,
      satisfies: [
        'None of yours, and that is deliberate. All three surfaces are windows onto your',
        'system rather than parts of it, so they fulfil no requirement in',
        '`docs/REQUIREMENTS.md` and have no row in `docs/TRACEABILITY.md`. Everything they',
        'display is read out of your own plan.',
      ],
      surfaceIndex: threeSurfaceIndex(),
      acceptance: threeSurfaceAcceptance(),
      seedBlock: threeSurfaceProgressSeedBlock(),
      prompt: threeSurfacePrompt(plan, schedule),
    },
    opts,
  );
}
