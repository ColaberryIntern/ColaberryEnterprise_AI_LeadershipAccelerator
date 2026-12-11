/**
 * WHICH surface files a render produces, decided in one place.
 *
 * ── WHY THIS IS NOT JUST SIX BOOLEANS INSIDE renderDocs ──────────────────────
 *
 * It was, and the consequence is RND-37. Six related gates computed inline, each
 * read by two or three places further down a 500-line function, and one of them
 * — the choice of STORY-000 document renderer — was simply never written. The
 * board row got the three-surface brief, the repo document got the one-surface
 * one, and nothing failed: there was no single expression anybody could read to
 * see that the two disagreed.
 *
 * Pulled out, the decision is one object you can print, and the question "what
 * does the three-surface shape actually put in a student's repo?" has an answer
 * that does not require rendering 24 files to find out. `renderDocs` was also
 * sitting exactly on the 500-line hard ceiling, so this is the split CLAUDE.md
 * requires before new code goes into it.
 *
 * ── THE ONE DISTINCTION THAT MATTERS HERE ────────────────────────────────────
 *
 * A story DOC and the demo ENGINE are gated differently, and conflating them
 * breaks the shape in opposite directions:
 *
 *   - The STORY-900 and STORY-950 docs must NOT render on the three-surface
 *     shape. Those surfaces live inside STORY-000's document there and have no
 *     board row of their own (see `legacySurfaceRows`), so a separate doc is a
 *     brief for a story the student cannot be graded on, linked from STORIES.md
 *     beside stories they can.
 *   - The demo kit MUST render on it. Surface 2 of the three is the operating
 *     demo, so the four `docs/demo-kit/` files are exactly as necessary there as
 *     they are when STORY-900 is its own row. Suppressing them alongside the doc
 *     would brief a student to build a demo and hand them no engine.
 *
 * PURE. No I/O. Reads a plan and a context, returns a decision.
 */
import type { BuildPlan } from './planContract';
import { COMMAND_CENTER_STORY_ID } from './commandCenterStory';
import { CONNECTED_DEMO_STORY_ID } from './connectedDemoStory';
import { PRODUCT_DEMO_STORY_ID } from './productDemoStory';
import {
  commandCenterStoryDoc,
  threeSurfaceStoryDoc,
  type Story000DocOptions,
} from './story000Document';

/** The context fields this decision reads, and nothing else. */
export interface SurfaceRenderInput {
  connectedDemo?: boolean;
  productDemo?: boolean;
  threeSurfaces?: boolean;
  setupRetired?: boolean;
  commandCenterOverride?: { storyId: string } | null;
}

export interface SurfaceRenderPlan {
  /** Whether STORY-000 is appended at the render layer at all. */
  addsCommandCenter: boolean;
  /** The id its doc is filed under — a domain project's is `<domain>.STORY-000`. */
  commandCenterStoryId: string;
  /**
   * The renderer for that doc. The three-surface shape and the one-surface shape
   * share a structure and differ only in content; see `story000Document.ts`.
   */
  storyDoc: (
    plan: BuildPlan,
    schedule?: Parameters<typeof commandCenterStoryDoc>[1],
    opts?: Story000DocOptions,
  ) => string;
  /** STORY-900 exists as its own thing in this render — read by STORIES.md and the seeds. */
  rendersDemo: boolean;
  /** …and gets its own `docs/stories/STORY-900.md`. False on the three-surface shape. */
  rendersDemoDoc: boolean;
  /** …and the engine ships. TRUE on the three-surface shape, where surface 2 needs it. */
  rendersDemoKit: boolean;
  /** STORY-950 exists as its own thing in this render. */
  rendersProductDemo: boolean;
  /** …and gets its own `docs/stories/STORY-950.md`. False on the three-surface shape. */
  rendersProductDemoDoc: boolean;
  /** STORY-000 covers all three surfaces. */
  threeSurfaces: boolean;
}

export function surfaceRenderPlan(plan: BuildPlan, ctx: SurfaceRenderInput): SurfaceRenderPlan {
  const threeSurfaces = ctx.threeSurfaces === true;

  // The PLAN wins wherever it carries one of these stories itself, because the
  // plan is the authority on every story it actually contains. Computed once
  // rather than at each reader: three copies of `connectedDemo && !planHasDemo`
  // is exactly how a plan ends up indexed in STORIES.md with no doc behind the
  // link.
  const planHasDemo = plan.stories.some((s) => s.id === CONNECTED_DEMO_STORY_ID);
  const planHasProductDemo = plan.stories.some((s) => s.id === PRODUCT_DEMO_STORY_ID);

  const rendersDemo = ctx.connectedDemo === true && !planHasDemo;
  const rendersProductDemo = ctx.productDemo === true && !planHasProductDemo;

  const override = ctx.commandCenterOverride ?? null;
  const commandCenterStoryId = override?.storyId ?? COMMAND_CENTER_STORY_ID;

  return {
    addsCommandCenter: ctx.setupRetired !== true
      && !plan.stories.some((s) => s.id === commandCenterStoryId),
    commandCenterStoryId,
    storyDoc: threeSurfaces ? threeSurfaceStoryDoc : commandCenterStoryDoc,
    rendersDemo,
    rendersDemoDoc: rendersDemo && !threeSurfaces,
    rendersDemoKit: rendersDemo || (threeSurfaces && !planHasDemo),
    rendersProductDemo,
    rendersProductDemoDoc: rendersProductDemo && !threeSurfaces,
    threeSurfaces,
  };
}
