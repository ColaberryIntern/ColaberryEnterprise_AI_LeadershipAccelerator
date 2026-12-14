/**
 * planSurfaces - what a plan is building, read from the plan rather than asked for.
 *
 * ## Why this exists
 *
 * `form_factor` records what kind of digital asset a build produces, and it is answered at
 * extraction time (`requirementExtraction.ts`). Every plan published before 2026-12-12 predates
 * that field: 167 of them, none carrying a value. The product demo brief therefore rendered
 * "**What this product is:** Not established." for all of them.
 *
 * That is true, and for a plan nobody can re-interview about it is also useless. Kahn Mechanical
 * Contractors' plan carries eight workspaces - seven dashboards a dispatcher, a service manager
 * and an invoicing clerk open at a desk, plus one invoice job that runs with no screen - and a
 * deck built from it still said the asset type was unsettled. Ali, on reading it: "This doesn't
 * show what we are building for them."
 *
 * ## What this module does, and what it refuses to do
 *
 * It reads the surfaces the plan ALREADY DESCRIBES. By the contract's own definition
 * (`StoryWorkspace.kind`), a `workspace` story is a person working at a screen and a `headless`
 * story is work with no screen. Counting those is reading, not guessing.
 *
 * It deliberately does NOT try to tell a web app from a portal from a mobile app. The plan holds
 * no signal that separates them - `workspace.ref` is a place name, not a device - and inventing
 * that distinction is exactly the fabricated product decision `form_factor` exists to prevent. A
 * derived surface is coarse on purpose, and every caller is told it is DERIVED rather than
 * decided, so the deck can say so too.
 *
 * The distinction that matters to a reader:
 *
 *   form_factor present  -> somebody DECIDED this. State it as the answer.
 *   form_factor absent   -> this is what the plan DESCRIBES. State it as read from the plan, and
 *                           say the kind was never recorded, so it still gets confirmed.
 *   nothing to derive    -> say nothing was found. Never fill the gap.
 *
 * ## Why the two predicates live here
 *
 * `workspaceStories` and `headlessStories` were local to `productDemoStory.ts`. They are the
 * definition of what a surface IS, so they belong beside the derivation that depends on them
 * rather than being copied next to it - a second copy would be free to drift, and the headless
 * rule in particular is easy to get wrong: a story with NO workspace at all counts as headless,
 * which is why the test is `!== 'workspace'` and not `=== 'headless'`.
 */
import type { BuildPlan, PlanStory } from './planContract';
import { FORM_FACTOR_LABELS, type FormFactorKind } from './planFormFactor';

/** Stories that happen at a screen a person opens. */
export const workspaceStories = (plan: BuildPlan): PlanStory[] =>
  (plan.stories ?? []).filter((s) => s.workspace?.kind === 'workspace');

/**
 * Stories with no screen of their own.
 *
 * `!== 'workspace'` rather than `=== 'headless'` on purpose: plans generated before 2026-10-10
 * carry no `workspace` at all, and a story with no recorded surface is not a screen.
 */
export const headlessStories = (plan: BuildPlan): PlanStory[] =>
  (plan.stories ?? []).filter((s) => s.workspace?.kind !== 'workspace');

/** A surface the plan describes: its kind, and the places in the plan that make it up. */
export interface DerivedSurface {
  kind: FormFactorKind;
  label: string;
  /** Workspace refs, or story titles for headless work. */
  places: string[];
}

/** Distinct workspace refs, in the order the plan first mentions each. */
export function placeNames(plan: BuildPlan): string[] {
  const seen: string[] = [];
  for (const s of workspaceStories(plan)) {
    const ref = (s.workspace?.ref ?? '').trim() || 'Unnamed workspace';
    if (!seen.includes(ref)) seen.push(ref);
  }
  return seen;
}

/**
 * The surfaces this plan describes.
 *
 * Returns an empty array when the plan describes neither screens nor headless work. That is a
 * real answer and the only honest one for an empty plan; callers must not substitute a default.
 */
export function deriveSurfaces(plan: BuildPlan): DerivedSurface[] {
  const out: DerivedSurface[] = [];
  const places = placeNames(plan);
  if (places.length) {
    out.push({ kind: 'web_app', label: FORM_FACTOR_LABELS.web_app, places });
  }
  const headless = headlessStories(plan);
  if (headless.length) {
    out.push({
      kind: 'headless_service',
      label: FORM_FACTOR_LABELS.headless_service,
      places: headless.map((s) => (s.title ?? '').trim() || s.id),
    });
  }
  return out;
}

/**
 * One sentence naming what the plan describes, for a reader who has never seen it.
 *
 * Written in counts rather than vocabulary, because "two surfaces, one web_app and one
 * headless_service" tells a client nothing while "seven screens your team opens in a browser,
 * plus one piece of work that runs with no screen at all" tells them what they are buying.
 * Returns null when there is nothing to describe, so a caller cannot print a sentence about
 * zero things.
 */
export function describeSurfaces(plan: BuildPlan): string | null {
  const surfaces = deriveSurfaces(plan);
  if (!surfaces.length) return null;
  const parts: string[] = [];
  const app = surfaces.find((s) => s.kind === 'web_app');
  if (app) {
    const n = app.places.length;
    parts.push(`${n} ${n === 1 ? 'screen' : 'screens'} your team opens in a browser`);
  }
  const svc = surfaces.find((s) => s.kind === 'headless_service');
  if (svc) {
    const n = svc.places.length;
    parts.push(`${n} ${n === 1 ? 'piece' : 'pieces'} of work that runs with no screen at all`);
  }
  return parts.join(', plus ');
}
