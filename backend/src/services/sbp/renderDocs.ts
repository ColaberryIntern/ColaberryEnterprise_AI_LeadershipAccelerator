/**
 * renderDocs — a BuildPlan becomes the document set written into the student's
 * workspace repo. PURE: no I/O, no clock, no randomness. Same plan in, byte-
 * identical files out.
 *
 * This is what makes the prompts honest. Every generated story prompt opens with
 * "Read this first: ./docs/REQUIREMENTS.md, ./docs/stories/STORY-nnn.md" — and
 * for a student those paths currently resolve to nothing, because nothing writes
 * them (docs/BUILD_PIPELINE_AUDIT.md, and SBP-GH-v1 §1). These renderers produce
 * the files; repoWriter (T12) commits them; buildStoryPrompt (T13) asserts every
 * path it names appears in the manifest.
 *
 * Acceptance criteria render as UNTICKED checkboxes because that is the progress
 * signal: SBP-GH-v1 §8 derives "done" from the repo, and a ticked box in
 * docs/stories/STORY-nnn.md is one of the three checks that unlocks mark-done.
 */
import { createHash } from 'crypto';
import { BuildPlan } from './planContract';
import {
  PROGRESS_FILE_PATH, PlanStorySeed, StoryProgressInput, renderProgressFile, serialiseProgressFile,
} from './verification/progressContract';
import { PLAN_FILE_PATH, buildPlanDocument, serialisePlanDocument } from './planDocument';
import { PROFILE_FILE_PATH, renderProfileSeed, serialiseProfileFile } from './profileContract';
import { STUDENT_DATA_CONTRACT_PATH, renderStudentDataContract } from './studentDataContract';
import type { Schedule } from './buildSchedule';
import type { UnderstandingItem } from '../delivery/projectUnderstanding';
import { NOJEKYLL_PATH } from './commandCenterLocation';
import {
  COMMAND_CENTER_STORY_ID,
  commandCenterStoryDoc,
  commandCenterStorySeed,
} from './commandCenterStory';
import {
  CONNECTED_DEMO_STORY_ID,
  connectedDemoStoryDoc,
  connectedDemoStorySeed,
} from './connectedDemoStory';
import {
  PRODUCT_DEMO_STORY_ID,
  productDemoStoryDoc,
  productDemoStorySeed,
} from './productDemoStory';
import { demoKitFiles } from './demoKit';
import type { RepoWriteAccess } from './repoConnect/connectionAccess';
import {
  BUILDER_PATH_CHECKLIST_PATH,
  builderPathChecklist,
} from '../agentDomain/builderPathChecklist';
import { capabilitySkillFiles } from '../agentDomain/capabilitySkill';
import {
  byKey, renderClaudeMd, renderRequirements, renderStories, renderStoryFile, renderTraceability,
} from './planDocSections';

export interface RenderedFile {
  /** Repo-relative, forward slashes, inside the allowlist. */
  path: string;
  content: string;
}

/**
 * A Command Center that is not the Student Build Pipeline's one (AF3.9).
 *
 * Supplied fully RENDERED so this module stays pure: the caller does the lookups and the markdown,
 * and `renderDocs` only places the strings. Agent-domain projects namespace their Command Center as
 * `<domain>.STORY-000` and carry SIX acceptance criteria rather than the SBP's five, so without
 * this the lookup below missed on the bare id and every domain builder's repo received a confident,
 * well-formed story about the wrong assignment. `agentDomainCommandCenterForSync` builds it.
 */
export interface CommandCenterOverride {
  /** The namespaced story id, e.g. `platform.STORY-000`. Decides the doc path and the seed key. */
  storyId: string;
  /** The rung the seed hangs on, e.g. `autonomy:R0`. */
  release: string | null;
  /** The criteria that reach `.colaberry/progress.json`, unticked. */
  acceptance: string[];
  /** Rendered markdown for `docs/stories/<storyId>.md`. */
  doc: string;
  /**
   * Anything else this Command Center needs in the repo — the committed data snapshot a public
   * page reads, and the tombstone that supersedes the wrong bare `STORY-000.md`. Every path is
   * re-checked against the allowlist like any other rendered file, and they are emitted in sorted
   * order so array order cannot reach the bytes.
   */
  files?: Array<{ path: string; content: string }>;
}

export interface RenderContext {
  /** Clone URL, when a repo is provisioned. Omitted ⇒ prompts must not cite paths. */
  repoUrl?: string | null;
  /**
   * Stamped into the MANIFEST ONLY, never into plan.json or progress.json.
   *
   * This is the freshness signal the Command Center reads, and it lives in the
   * manifest because the manifest is excluded from the change comparison in
   * `changedFiles`. Put a clock in either of the other two files and every sync
   * commits a file whose only difference is the time it was written — churning
   * the student's git history to say nothing. Passed in, never read from a
   * clock here, so rendering stays pure.
   */
  generatedAt?: string;
  planVersion?: number;
  planSha256?: string;
  correlationId?: string;
  /**
   * Manifest only, like the clock. The agent copies both into the enrichment
   * file it writes when a story finishes: the project it is evidence for, and
   * the truth revision it read before starting.
   */
  projectId?: string | null;
  truthRevision?: number | null;
  /** Real cohort dates. Null ⇒ the plan renders without due dates, as before. */
  schedule?: Schedule | null;
  /**
   * The project's intake truth, and the revision it is at.
   *
   * Feeds two places that were both missing it: `derived.understanding` in
   * plan.json (so the Command Center can quote the student's own words) and the
   * "What the platform understands about this project" section of STORY-000.md,
   * which every story prompt tells the agent to read and which no production
   * caller ever rendered. Omitted ⇒ both render without it, as before.
   */
  truth?: { items: readonly UnderstandingItem[]; revision?: number | null } | null;
  /**
   * Server-side build progress, mirrored into progress.json so a static page
   * can show what is verified with no API call. Omitted ⇒ the plan side only.
   */
  progress?: StoryProgressInput[] | null;
  /** story_id ⇒ `YYYY-MM-DD` from `student_tasks.due_baseline_on` (write-once). */
  baselineByStory?: Record<string, string | null> | null;
  /** Where the student's Command Center is published, when it is. */
  commandCenterUrl?: string | null;
  /**
   * What the PLATFORM can do with this student's repo — `writeAccessOf(connection)`.
   *
   * Read by STORY-000's doc and by nothing else, because STORY-000's doc is the
   * only document that makes a claim about what is in the repo: it told every
   * student their criteria were "already seeded" in `.colaberry/progress.json`,
   * which is true only where we hold `push` — one repo in thirteen.
   *
   * OMITTED MEANS "NOT ESTABLISHED", and the renderer treats that as not-seeded.
   * That is the safe direction: the not-seeded text is true either way, the
   * seeded text is false the moment we are wrong, and the cost of being wrong is
   * an agent that invents criteria no verifier can match. Callers that know the
   * answer pass it; callers that do not, do not have to.
   */
  repoWriteAccess?: RepoWriteAccess | null;
  /**
   * Replace the SBP Command Center with a domain-native one. Omitted ⇒ unchanged behaviour, which
   * is what every ordinary student build takes.
   */
  commandCenterOverride?: CommandCenterOverride | null;
  /**
   * The paths already in the repository, when the caller knows them.
   *
   * Read ONLY by the builder-path checklist, which ticks a stage when its artifact is
   * present. Optional so every existing caller compiles unchanged, and null or absent renders
   * as NOT RECORDED rather than as not done: "I have not looked" and "you have not done it"
   * are different statements and only one of them is about the builder.
   */
  existingRepoPaths?: ReadonlyArray<string> | null;
  /**
   * Render STORY-900, the Connected Demo, and ship the demo kit with it.
   *
   * OMITTED MEANS OFF. Every existing caller - `docsBundle.ts`, `refreshRepoDocuments.ts`,
   * `studentProgressFile.ts` - therefore compiles and renders byte-for-byte what it renders
   * today until it deliberately passes the flag. That is the whole reason this is an optional
   * boolean on the context rather than a module-level flag read in here: a renderer that changes
   * its output because of an environment variable is one nobody can test in both states.
   */
  connectedDemo?: boolean;
  /**
   * Whether this render includes STORY-950, the product demo.
   *
   * OMITTED MEANS OFF, for the same reason `connectedDemo` above is optional: a renderer
   * whose output depends on an environment variable it reads itself cannot be tested in
   * both states. Every existing caller keeps rendering byte-for-byte what it renders today
   * until it deliberately passes this.
   */
  productDemo?: boolean;
  /** L13.4: the platform built the Command Center and demo. OMITTED MEANS STORY-000 is rendered. */
  setupRetired?: boolean;
}

/**
 * The ONLY paths the platform may write in a student's repo (SBP-GH-v1 FR-027).
 * Everything else in that repo is theirs. repoWriter re-checks this before any
 * network call; enforcing it here too means a bad path cannot even be produced.
 *
 * `artifacts/**` was added 2026-08-20 so the weekly curriculum artifacts a
 * student builds in Claude Code land in their repo instead of only on the
 * platform's uploads volume. It is deliberately a THIRD root rather than a
 * subfolder of `docs/`: `docs/` is the generated plan, rewritten wholesale on
 * every sync, and an artifact must never be at risk of being rewritten by a
 * plan republish.
 */
export const PATH_ALLOWLIST = [
  /^CLAUDE\.md$/, /^docs\/.+/, /^\.colaberry\/.+/, /^artifacts\/.+/,
  // `.nojekyll`, exactly, and nothing else at the root. Without it GitHub Pages
  // runs Jekyll, Jekyll skips every path that starts with a dot, and a
  // published Command Center 404s on `.colaberry/plan.json`: correct page,
  // no data. The file's content is irrelevant to Pages; only its presence is.
  /^\.nojekyll$/,
];

const NOJEKYLL_CONTENT = 'GitHub Pages: serve this repo as-is, so the Command Center can read .colaberry/*.json.\n';

export function isAllowedPath(path: string): boolean {
  return PATH_ALLOWLIST.some((re) => re.test(path));
}

export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenderError';
  }
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');


// ── the file set ────────────────────────────────────────────────────────────

/**
 * Render the complete document set. Throws rather than emitting a path outside
 * the allowlist — a bad path must fail loudly here, not be warned about later.
 */
export function renderDocs(plan: BuildPlan, ctx: RenderContext = {}): RenderedFile[] {
  if (!plan?.stories?.length) throw new RenderError('cannot render documents for a plan with no stories');

  // The plan in canonical order — arrays sorted by their natural key. Two
  // structurally identical plans whose arrays arrived in a different order must
  // render byte-identically, or repoWriter sees a changed hash and commits a
  // change that is not one (FR-026). `.colaberry/plan.json` has always been
  // serialised from this; STORY-000's doc needs it too, because
  // `commandCenterPrompt` walks `requirements` and `stories` in the order it is
  // handed them and would otherwise leak the caller's array order into the file.
  const orderedPlan: BuildPlan = {
    ...plan,
    requirements: byKey(plan.requirements, (r) => r.id),
    releases: byKey(plan.releases, (r) => r.key),
    stories: byKey(plan.stories, (s) => s.id),
  };

  /*
   * Whether this render includes STORY-900. Computed ONCE, up here, and read by three places:
   * the STORIES.md index, the story doc and kit below, and the progress seed.
   *
   * One expression rather than three, because three copies of `ctx.connectedDemo && !planHasDemo`
   * is exactly how a plan ends up indexed in STORIES.md with no doc behind the link.
   */
  const planHasDemo = plan.stories.some((s) => s.id === CONNECTED_DEMO_STORY_ID);
  const rendersDemo = ctx.connectedDemo === true && !planHasDemo;
  // The third surface, computed once for the same three readers and the same reason.
  const planHasProductDemo = plan.stories.some((s) => s.id === PRODUCT_DEMO_STORY_ID);
  const rendersProductDemo = ctx.productDemo === true && !planHasProductDemo;

  const releaseByKey = new Map(plan.releases.map((r) => [r.key, r]));
  const files: RenderedFile[] = [
    { path: 'docs/REQUIREMENTS.md', content: renderRequirements(plan) },
    { path: 'docs/STORIES.md', content: renderStories(plan, rendersDemo, ctx.setupRetired === true, rendersProductDemo) },
    { path: 'docs/TRACEABILITY.md', content: renderTraceability(plan) },
    // The field-by-field spec of `.colaberry/plan.json` and `.colaberry/progress.json`.
    // Plan-independent by design (see studentDataContract), so it costs one
    // constant-content file per repo and never churns a sync. It is here rather
    // than only in the platform repo because a student writing a Command Center
    // against a schema they cannot read guesses — and three of them have.
    { path: STUDENT_DATA_CONTRACT_PATH, content: renderStudentDataContract(ctx.setupRetired === true) },
    { path: 'CLAUDE.md', content: renderClaudeMd(plan, ctx) },
    // The builder-path entry point and its checklist.
    //
    // HERE, not in `docsBundle.ts`: that is the ZIP DOWNLOAD path, which takes whatever this
    // function returns and adds one notice. The repo-write path is this function into
    // `repoWriter.ts`, driven by `refreshRepoDocuments.ts`. Editing the bundle would have
    // shipped the file to the download and to no repository at all.
    //
    // The path satisfies PATH_ALLOWLIST below via the docs/ rule, so this cannot throw. A
    // `.claude/skills/...` path would have raised a RenderError and broken document sync for
    // every builder on the first run after deploy.
    {
      path: BUILDER_PATH_CHECKLIST_PATH,
      content: builderPathChecklist(ctx.existingRepoPaths ?? null),
    },
    // The per-stage instructions the checklist above points at. In `docs/`, which the
    // allowlist below permits; `.claude/skills/...` would have thrown a RenderError and
    // broken document sync for every builder on the first run after deploy.
    ...capabilitySkillFiles(),
  ];

  for (const story of byKey(plan.stories, (s) => s.id)) {
    files.push({
      path: `docs/stories/${story.id}.md`,
      content: renderStoryFile(plan, story, releaseByKey.get(story.release)),
    });
  }

  // STORY-000 — appended at the RENDER layer, never inserted into plan.stories.
  //
  // The Command Center is scaffolding the platform authors, so it is kept out of
  // the plan on purpose: the traceability gate, the XP divisor and materialize
  // ordering all read `plan.stories`, and moving it there would change all three.
  // But the loop above iterates `plan.stories`, so the consequence was that
  // STORY-000 — the one story EVERY student builds first — was the only story
  // with no doc in the repo and no entry in progress.json. Its prompt existed
  // solely on `student_tasks.build`, so a fresh Claude Code session had nothing
  // local to read and had to author its claims from memory of a prompt it had
  // never seen. It made none, and verification reported 0 of 3 with an empty
  // `rejected_claims`. Confirmed in production on 2026-08-15, one build before a
  // cohort of ~30 would have hit the same wall.
  //
  // Appending here is the same move `buildVerificationService` already makes
  // when it appends STORY-000's spec, with the same defensive dedup: if a plan
  // ever carries its own STORY-000, the PLAN wins, because the plan is the
  // authority on every story it actually contains.
  //
  // AF3.9: WHICH Command Center is a question, not a constant. An agent-domain project's is
  // `<domain>.STORY-000` with six criteria. Testing the bare id against those plans always missed,
  // so the branch below fired and seeded the SBP's five — a correct file about the wrong story.
  // The override carries the id, so the lookup, the doc path and the seed key move together and
  // cannot disagree.
  const override = ctx.commandCenterOverride ?? null;
  const commandCenterStoryId = override?.storyId ?? COMMAND_CENTER_STORY_ID;
  const addsCommandCenter = ctx.setupRetired !== true
    && !plan.stories.some((s) => s.id === commandCenterStoryId);
  if (addsCommandCenter) {
    files.push({
      path: `docs/stories/${commandCenterStoryId}.md`,
      // Ordered plan, so array order cannot reach the bytes. No schedule:
      // renderDocs is pure and has no access to one, and the due dates it would
      // add live on the portal task row anyway. The build brief is the same.
      //
      // `repoWriteAccess` is what decides whether this doc may claim the
      // criteria are seeded. Threaded rather than assumed: this same renderer
      // produces the repo write AND the downloadable bundle, and the bundle goes
      // to students whose repos the platform cannot touch.
      //
      // The schedule and the truth ARE passed now. The doc used to be rendered
      // with neither, while the portal copy of the same prompt carried the
      // schedule: the student's pasted prompt named release dates and a demo
      // target that the repo copy and plan.json did not, and the enrichment
      // step sent every agent to read a truth section that was never rendered.
      // Same inputs as plan.json below, so the three cannot disagree.
      content: override
        ? override.doc
        : commandCenterStoryDoc(orderedPlan, ctx.schedule ?? null, {
          writeAccess: ctx.repoWriteAccess ?? null,
          truth: ctx.truth ?? undefined,
        }),
    });
  }

  /*
   * STORY-900, the Connected Demo, beside STORY-000 and gated.
   *
   * It is HARD-dependent on STORY-000: the sample data takes its shape from
   * `command-center/data-model.json`, which STORY-000 authors. The story's own prompt tells the
   * agent to stop if that file is absent rather than invent tables, and `connectedDemoSpec.ts`
   * refuses on the platform side for the same reason. Rendering it here is cheap and does not
   * create that dependency; it documents it.
   *
   * The same defensive dedup as above: if a plan ever carries its own STORY-900, the PLAN wins,
   * because the plan is the authority on every story it actually contains.
   *
   * The kit ships WITH the story, not separately. Four files under `docs/demo-kit/`, which the
   * `docs/` rule in PATH_ALLOWLIST already permits. The demo the builder writes lives in
   * `demo/`, which is deliberately NOT on the allowlist: that directory belongs to their agent,
   * exactly as `index.html` does for STORY-000.
   */
  if (rendersDemo) {
    files.push({
      path: `docs/stories/${CONNECTED_DEMO_STORY_ID}.md`,
      // Ordered plan, for the reason the Command Center doc above gives: array order must not
      // reach the bytes, or a sync commits a file whose only change is the order it was built in.
      content: connectedDemoStoryDoc(orderedPlan),
    });
    files.push(...demoKitFiles());
  }

  /*
   * STORY-950, the product demo. No kit ships with it: unlike the connected demo there is no
   * engine to hand over, because the deliverable is one self-contained page rather than a
   * renderer driven by a spec. The brief carries what must be true instead; see
   * `productDemoStory.ts` for why each criterion is there.
   */
  if (rendersProductDemo) {
    files.push({
      path: `docs/stories/${PRODUCT_DEMO_STORY_ID}.md`,
      // Ordered plan, for the reason the two docs above give: array order must not reach the
      // bytes, or a sync commits a file whose only change is the order it was built in.
      content: productDemoStoryDoc(orderedPlan),
    });
  }

  // Machine-readable bookkeeping, and the data half of the Command Center. The
  // manifest is what conflict detection and prompt-path assertion both read, so
  // it is built from the files above rather than restated — it cannot describe a
  // file that was not rendered.
  //
  // Array order must not reach the bytes: two structurally identical plans whose
  // arrays arrived in a different order must produce byte-identical output, or
  // repoWriter sees a changed hash and makes a commit that changes nothing —
  // breaking the "unchanged ⇒ no commit" guarantee (FR-026) and churning the
  // student's history. This file no longer serialises `orderedPlan` directly;
  // `buildPlanDocument` re-sorts every collection it emits for exactly that
  // reason, so the guarantee holds through the wider v2 document.
  //
  // STORY-000 is deliberately NOT in it: this file mirrors the plan, and the
  // plan does not contain the Command Center.
  files.push({
    path: PLAN_FILE_PATH,
    content: serialisePlanDocument(buildPlanDocument(plan, {
      repoUrl: ctx.repoUrl ?? null,
      planVersion: ctx.planVersion ?? null,
      planSha256: ctx.planSha256 ?? null,
      schedule: ctx.schedule ?? null,
      baselineByStory: ctx.baselineByStory ?? null,
      truth: ctx.truth?.items ?? null,
    })),
  });
  // The two-way contract. The platform writes the plan side — every story, every
  // acceptance criterion, all `passed: false`; Claude Code writes the completion
  // side back. Seeding the criterion TEXT here is what makes the reader strict
  // without being hostile: the agent flips a boolean rather than retyping a
  // sentence, so honest claims match the plan exactly and only invented ones get
  // rejected. repoWriter merges this over whatever is already in the repo so a
  // republish does not wipe the student's ticks.
  //
  // STORY-000 is seeded here too, for the same reason its doc is rendered above:
  // without an entry, the agent had to AUTHOR the story block and every one of its
  // criterion sentences from scratch, which is precisely the retyping this file
  // exists to remove. Seeded, it flips booleans like every other story.
  // `renderProgressFile` sorts by id, so STORY-000 lands first and the output
  // stays byte-identical across renders — repoWriter's content-hash idempotency
  // depends on that. repoWriter then MERGES this over the file already in the
  // repo, so adding the skeleton cannot reset a flag the student has set.
  //
  // The override's criteria are the SIX the portal grades, so seeding them here is what finally
  // makes the two sides agree. `mergeProgressFile` maps over the RENDERED stories, so the stale
  // bare `STORY-000` entry already sitting in a domain builder's repo is dropped on the next sync
  // rather than left beside the real one — the file self-heals, which the markdown cannot.
  const progressSeeds: PlanStorySeed[] = [
    ...byKey(plan.stories, (s) => s.id),
    ...(addsCommandCenter
      ? [override
        ? { id: override.storyId, release: override.release, acceptance: [...override.acceptance] }
        : commandCenterStorySeed()]
      : []),
    // Seeded for the same reason STORY-000 is: without an entry the agent retypes the acceptance
    // criteria from memory, and the verifier then matches nothing it wrote. `rendersDemo` and
    // not `ctx.connectedDemo`, so a plan that carries its own STORY-900 is seeded from the plan.
    ...(rendersDemo ? [connectedDemoStorySeed()] : []),
    // Same again for STORY-950, and `rendersProductDemo` rather than `ctx.productDemo`, so a
    // plan that carries its own copy is seeded from the plan.
    ...(rendersProductDemo ? [productDemoStorySeed()] : []),
  ];
  files.push({
    path: PROGRESS_FILE_PATH,
    content: serialiseProgressFile(
      renderProgressFile(progressSeeds, plan.project_name, {
        progress: ctx.progress ?? null,
        repoUrl: ctx.repoUrl ?? null,
      }),
    ),
  });
  // The portfolio layer. SEEDED ONLY — repoWriter replaces this with whatever
  // the student already has, so the bytes below are what a repo gets exactly
  // once and never again. Emitted here rather than at the writer so it appears
  // in the manifest and in the downloadable bundle like every other file.
  files.push({
    path: PROFILE_FILE_PATH,
    content: serialiseProfileFile(renderProfileSeed({
      repoUrl: ctx.repoUrl ?? null,
      commandCenterUrl: ctx.commandCenterUrl ?? null,
    })),
  });
  // The override's own files — the committed data snapshot a public Command Center reads, and the
  // tombstone that supersedes the wrong bare `STORY-000.md`. BEFORE the manifest, because the
  // manifest is built from `files` and a path missing from it is a path prompt assembly refuses to
  // cite. Sorted, so array order cannot reach the bytes and churn a commit that changes nothing.
  for (const extra of [...(override?.files ?? [])].sort((a, b) => a.path.localeCompare(b.path))) {
    files.push({ path: extra.path, content: extra.content });
  }
  // Constant content, so it costs one commit per repo ever and never churns.
  files.push({ path: NOJEKYLL_PATH, content: NOJEKYLL_CONTENT });
  files.push({
    path: '.colaberry/manifest.json',
    content: `${JSON.stringify({
      generated_at: ctx.generatedAt ?? null,
      plan_version: ctx.planVersion ?? null,
      plan_sha256: ctx.planSha256 ?? null,
      correlation_id: ctx.correlationId ?? null,
      project_id: ctx.projectId ?? null,
      truth_revision: ctx.truthRevision ?? null,
      files: files.map((f) => ({ path: f.path, sha256: sha256(f.content) })),
    }, null, 2)}\n`,
  });

  for (const f of files) {
    if (!isAllowedPath(f.path)) {
      throw new RenderError(`refusing to render "${f.path}" — outside the platform write allowlist`);
    }
  }
  return files;
}

/** The paths a manifest declares — what prompt assembly checks against (FR-032). */
export function manifestPaths(files: RenderedFile[]): string[] {
  const manifest = files.find((f) => f.path === '.colaberry/manifest.json');
  if (!manifest) return [];
  const parsed = JSON.parse(manifest.content) as { files: Array<{ path: string }> };
  return parsed.files.map((f) => f.path);
}
