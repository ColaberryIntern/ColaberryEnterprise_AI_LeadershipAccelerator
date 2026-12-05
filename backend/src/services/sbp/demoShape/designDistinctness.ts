import { resolveDesign, differingGroups, TOKEN_GROUPS } from './designTokens';
import { designForAttention } from './designArchetypes';
import { registerTokens } from './designRegisters';
import { chooseAttentionModel, chooseRegister } from './designChoice';

/**
 * designDistinctness - do two demos built from two different plans actually look different.
 *
 * ## The complaint this module answers, in Ali's words
 *
 * "I've seen a few buildouts thusfar and I'm very underwhelmed with the demo website design. It's
 * trash and looks the same every time."
 *
 * Every rung before this one made a demo ABLE to look different. None of them could tell whether
 * it did. That gap is the reason the sameness survived four merged tickets and a production deploy:
 * the pipeline had no measurement that two demos were alike, so "it worked" meant the tests about
 * each piece passed, and a system can pass every test about its pieces while producing one look.
 *
 * ## Why the resolution lives HERE and the renderer calls it
 *
 * The obvious way to write this gate is to reimplement the renderer's precedence inside the test:
 * stated design beats accent beats trade beats room. That gate would measure a copy, and a copy
 * drifts in exactly the direction that hides the bug, because whoever changes the renderer is not
 * the person maintaining the gate. So the precedence moved OUT of `demoRender.ts` and into
 * `resolveLook` below, and the renderer now calls it. There is one copy of the rule, and the gate
 * measures the same code that writes the stylesheet.
 *
 * ## What the bar is, and why it is groups rather than tokens
 *
 * Five of the eight token groups must differ between any two demos built from different plans.
 *
 * A count of differing TOKENS would be the wrong measure and would have passed all along: a
 * palette nudged by one shade scores high on tokens and reads as the same room. Groups are the unit
 * a reader actually perceives, and the partition is deliberate. A register owns `type` outright; an
 * archetype owns `surface`, `text`, `status`, `density` and `motion` outright; `brand` and `chart`
 * are SHARED. So two trades in ONE room differ in three groups (type, brand, chart) while two
 * rooms under ONE trade differ in five or six. Five is therefore a bar that a one-axis change
 * cannot clear on its own: it demands the two plans differ in BOTH how the work is watched and
 * what trade it is, which is what "a different business" means.
 *
 * The bar moved from four of six to five of eight when the tempo and stakes tokens landed, because
 * a bar stated as a count is really a fraction, and adding groups without raising it would have
 * quietly cut the demand from two thirds of the page to half of it.
 *
 * ## The gate has to be able to fail, and the proof is that it did
 *
 * A gate written after the fix, which passes, is indistinguishable from a gate that asserts
 * nothing. So `derive: false` reproduces the engine as it was before the chooser landed: claims
 * are read only from what a spec STATES, and nothing is inferred. Run over the same corpus that
 * clears the bar, that mode scores zero differing groups on every pair, because no live spec stated
 * a claim and so every demo fell through to the engine default. `designDistinctness.test.ts`
 * asserts both directions, and the failing direction is the one that makes the passing one mean
 * something.
 *
 * Pure. No I/O. No DOM.
 */

/**
 * Five of eight. See the docblock: a one-axis change cannot clear it, which is the point.
 *
 * It was four of six until the tempo and stakes tokens added the `density` and `motion` groups on
 * 5 Dec 2026, and it moved in the same change on purpose. The bar is a FRACTION wearing the
 * clothes of a count: four of six demands that two thirds of the page differ, four of eight only
 * that half of it does. Adding groups without moving the bar would have weakened this gate while
 * every test it has still passed, which is the exact shape of the bug the gate exists to catch.
 *
 * Five rather than six because six would refuse an honest pair. Measured across all fifteen
 * same-trade room pairs, the weakest is ledger against chronicle at five: both are read closely
 * rather than watched, so both set `motion` to zero and that group ties, while density, surface,
 * text, status and chart all move. A bar of six would call those two the same demo, and they are
 * not: one is a record being audited and the other an account being read.
 */
export const DISTINCTNESS_BAR = 5;

/** The groups this bar is measured over, so a caller can say "4 of 6" without counting by hand. */
export const GROUP_COUNT = Object.keys(TOKEN_GROUPS).length;

/** A structural view of the spec fields the look depends on, and nothing else. */
/**
 * The part of a spec the look depends on, and now also the parts the RATIONALE reads.
 *
 * Widened after `tsconfig.test.json` caught the gap: `designRationale` takes this same view and
 * reads `entities` and `screens` through a cast, so the type described less than the code touched
 * and every fixture had to lie to satisfy it. A view type that needs a cast to be used is not a
 * contract, it is a comment. `app` keeps its four named fields and gains an index signature
 * because a spec's app block carries a name and a persona this module has no opinion about.
 */
export interface SpecLookView {
  app?: ({
    design?: unknown;
    accent?: unknown;
    attention_model?: { kind?: unknown } | null;
    register?: { kind?: unknown } | null;
  } & Record<string, unknown>) | null;
  events?: unknown;
  entities?: unknown;
  screens?: unknown;
}

export interface ResolvedLook {
  /** The room, stated or derived, or null when the spec earned none. */
  room: string | null;
  /** The trade, stated or derived, or null when the spec proved none or states its own design. */
  trade: string | null;
  /** True when the spec stated `app.design` and both inferred layers were therefore dropped. */
  statedItsOwn: boolean;
  /** Exactly what the renderer writes into `:root`, in the engine's token order. */
  declarations: Array<{ property: string; value: string }>;
  /** The merged token map, before resolution, so `differingGroups` can read it. */
  design: Readonly<Record<string, unknown>>;
}

export interface ResolveLookOptions {
  /**
   * Infer a claim the spec did not state. Defaults to true, which is production.
   *
   * `false` is not a feature and no caller in `src/` passes it. It exists so the gate can
   * reproduce the engine as it behaved before the chooser, and show that this same measurement
   * scores zero there. A flag whose only consumer is a test is usually a smell; here the thing
   * being tested IS the difference between the two behaviors, so there is nothing else it could be.
   */
  derive?: boolean;
}

/**
 * Work out the look one spec gets, by the same precedence the stylesheet is written with.
 *
 * The order, strongest first, and each step's reason:
 *
 *   1. `app.design` - the business stated its own tokens. It drops BOTH inferred layers whole
 *      rather than merging over them, because a half-dressed room is one nobody designed.
 *   2. `app.accent` - a brand mark. It survives an inferred room, so an inference never overrules
 *      the one lever that was real before any of this shipped.
 *   3. the register - what trade this is. Seven tokens, and only ever ON TOP of an earned room:
 *      applied to the engine default it would produce one trade's typefaces over another's
 *      everything else.
 *   4. the archetype - how the work is watched. The base layer, and the one that makes the
 *      register safe to apply.
 */
export function resolveLook(spec: SpecLookView, opts: ResolveLookOptions = {}): ResolvedLook {
  const derive = opts.derive !== false;
  const app = spec.app || {};

  const statedItsOwn = Boolean(app.design);
  const stateRoom = app.attention_model?.kind;
  const room = stateRoom ?? (derive
    ? chooseAttentionModel({ events: spec.events as never })?.kind ?? null
    : null);
  const earned = statedItsOwn ? null : designForAttention(room);

  const stateTrade = app.register?.kind;
  const trade = stateTrade ?? (derive ? chooseRegister(spec)?.kind ?? null : null);
  const traded = earned ? registerTokens(trade) : null;

  const design = {
    ...(earned || {}),
    ...(traded || {}),
    ...(typeof app.accent === 'string' ? { accent: app.accent } : {}),
    ...(statedItsOwn && typeof app.design === 'object' && app.design ? app.design : {}),
  } as Readonly<Record<string, unknown>>;

  return {
    room: (typeof room === 'string' ? room : null),
    trade: traded ? (typeof trade === 'string' ? trade : null) : null,
    statedItsOwn,
    declarations: resolveDesign(design),
    design,
  };
}

/** One pair of plans whose demos are too much alike, named and measured. */
export interface SamenessPair {
  a: string;
  b: string;
  /** The groups that DID differ. Shorter than the bar is the failure. */
  groups: string[];
  /** What each one resolved to, so a reader can see why without re-deriving it. */
  looks: [string, string];
}

/** A plan in the corpus: a label a human recognizes, plus the spec itself. */
export interface LabeledSpec {
  label: string;
  spec: SpecLookView;
}

/**
 * Every pair in a corpus that differs in fewer than `bar` token groups.
 *
 * Returns the pairs rather than a boolean for the same reason `contrastFailures` does: a gate that
 * only knows "these demos are too similar" sends the reader back to work out which two and in what
 * way. An empty array is the pass.
 */
export function samenessFailures(
  corpus: ReadonlyArray<LabeledSpec>,
  opts: ResolveLookOptions & { bar?: number } = {},
): SamenessPair[] {
  const bar = opts.bar ?? DISTINCTNESS_BAR;
  const looks = corpus.map((entry) => ({ entry, look: resolveLook(entry.spec, opts) }));
  const out: SamenessPair[] = [];

  for (let i = 0; i < looks.length; i += 1) {
    for (let j = i + 1; j < looks.length; j += 1) {
      const left = looks[i];
      const right = looks[j];
      const groups = differingGroups(left.look.design, right.look.design);
      if (groups.length >= bar) continue;
      out.push({
        a: left.entry.label,
        b: right.entry.label,
        groups,
        looks: [describeLook(left.look), describeLook(right.look)],
      });
    }
  }
  return out;
}

/** "gate/clinical", or "engine default" when a spec earned nothing. Used in failure text only. */
export function describeLook(look: ResolvedLook): string {
  if (look.statedItsOwn) return 'stated its own design';
  if (!look.room) return 'engine default';
  return `${look.room}/${look.trade || 'no trade'}`;
}

/**
 * How many distinct looks a corpus produces, which is the number Ali's complaint is about.
 *
 * Counted on the resolved declarations rather than on the room and trade names, because two
 * different names that resolve to the same bytes are the same look however the pipeline labels
 * them, and labeling is the thing a system under pressure to look varied would fudge first.
 */
export function distinctLooks(
  corpus: ReadonlyArray<LabeledSpec>,
  opts: ResolveLookOptions = {},
): number {
  const seen = new Set<string>();
  for (const entry of corpus) {
    const look = resolveLook(entry.spec, opts);
    seen.add(look.declarations.map((d) => `${d.property}:${d.value}`).join(';'));
  }
  return seen.size;
}
