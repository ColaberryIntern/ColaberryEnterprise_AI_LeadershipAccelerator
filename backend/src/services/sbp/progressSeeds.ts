/**
 * What `.colaberry/progress.json` is seeded with.
 *
 * ── WHY IT LEFT renderDocs.ts ───────────────────────────────────────────────
 *
 * renderDocs.ts sat at 511 lines against a 500-line hard ceiling, and the
 * three-surface change needed to add to it. CLAUDE.md requires the split
 * first. This is a clean unit to lift: it answers one question, it is pure,
 * and its reasoning is long enough that it was most of what made that file
 * hard to read.
 *
 * ── WHY SEEDING EXISTS AT ALL ───────────────────────────────────────────────
 *
 * Without an entry per story, the build agent has to AUTHOR each story block
 * and every criterion sentence from scratch, which is exactly the retyping the
 * doc pipeline exists to remove — and the verifier then matches nothing the
 * agent wrote. Seeded, the agent flips booleans like every other story.
 *
 * `renderProgressFile` sorts by id, so the output stays byte-identical across
 * renders; repoWriter's content-hash idempotency depends on that. repoWriter
 * MERGES this over the file already in the repo, so adding the skeleton can
 * never reset a flag a student has set, and `mergeProgressFile` maps over the
 * RENDERED stories, so a stale bare `STORY-000` entry in an older repo is
 * dropped on the next sync rather than left sitting beside the real one. The
 * file self-heals; the markdown cannot.
 *
 * PURE. No I/O.
 */
import type { PlanStorySeed } from './verification/progressContract';
import { commandCenterStorySeed } from './commandCenterStory';
import { connectedDemoStorySeed } from './connectedDemoStory';
import { productDemoStorySeed } from './productDemoStory';
import { threeSurfaceStorySeed } from './threeSurfaceStory';

/** A build-specific replacement for STORY-000's criteria, where one exists. */
export interface CommandCenterSeedOverride {
  storyId: string;
  release: string | null;
  acceptance: readonly string[];
}

export interface ProgressSeedArgs {
  /** The plan's own stories, already de-duplicated by id by the caller. */
  planSeeds: PlanStorySeed[];
  /** Does this build get a STORY-000 entry at all? */
  addsCommandCenter: boolean;
  /** Build-specific criteria for STORY-000, or null. */
  override: CommandCenterSeedOverride | null;
  /**
   * `rendersDemo` / `rendersProductDemo` rather than the raw ctx flags, so a
   * plan that carries its OWN STORY-900 or STORY-950 is seeded from the plan
   * instead of twice.
   */
  rendersDemo: boolean;
  rendersProductDemo: boolean;
  /** STORY-000 is one story covering all three surfaces. */
  threeSurfaces: boolean;
}

/**
 * ONE seed for all three surfaces, or three seeds, but never both.
 *
 * Three entries against one board row would have the portal grading three
 * stories a student holds one task for, and the completion denominator would
 * be three times the work they were actually asked to do.
 *
 * An `override` still wins where one exists. Its criteria are the ones the
 * portal actually grades for that build, and silently replacing them with the
 * composed list would put the checklist and the verifier back out of step —
 * the #1490 defect from the other direction. A build with an override and the
 * three-surface flag on therefore keeps its override, and that is deliberate
 * rather than an oversight: the override is a statement about THAT build.
 */
export function buildProgressSeeds(args: ProgressSeedArgs): PlanStorySeed[] {
  const {
    planSeeds, addsCommandCenter, override, rendersDemo, rendersProductDemo, threeSurfaces,
  } = args;

  const surfaceSeed = (): PlanStorySeed => {
    if (override) {
      return {
        id: override.storyId,
        release: override.release,
        acceptance: [...override.acceptance],
      } as PlanStorySeed;
    }
    return threeSurfaces ? threeSurfaceStorySeed() : commandCenterStorySeed();
  };

  return [
    ...planSeeds,
    ...(addsCommandCenter ? [surfaceSeed()] : []),
    ...(rendersDemo && !threeSurfaces ? [connectedDemoStorySeed()] : []),
    ...(rendersProductDemo && !threeSurfaces ? [productDemoStorySeed()] : []),
  ];
}
