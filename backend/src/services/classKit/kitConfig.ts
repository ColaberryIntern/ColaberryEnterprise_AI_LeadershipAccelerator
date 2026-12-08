/**
 * kitConfig.ts — the instructor-adjustable overrides that modulate a Class Kit
 * spec build. Pure (no DB/I/O) — the DB read/write lives in
 * sessionKitConfigService.ts, which is the only thing that imports this into a
 * live_sessions column. buildKitSpec/kitSpecDaySlides apply it deterministically,
 * so the same (content, config) pair always renders the same deck.
 *
 * Design: every customizable category follows the same contract — a toggle to
 * turn it off, and either a cap (`max`) or an `overrides` array that, when set,
 * FULLY REPLACES the authored defaults for that category. There is no partial
 * patch/merge of individual authored items — "null = use my defaults, set =
 * here's your full replacement" is one mental model applied everywhere, which
 * keeps both the UI and this module simple.
 */
import { StoryBeat, ClassPrompt, Interaction } from '../../data/classSessionPlan';
import { EvidenceClaim, TeachSlide } from '../../data/classTeachContent';

export interface StoryBeatOverride extends StoryBeat {
  /** Which run-of-show segment to insert after (e.g. 'business-problem',
   * 'architecture', 'welcome') — the same segment ids used in the authored
   * `storyBeats` maps in classSessionPlan.ts. */
  segment: string;
}

/** One survey question ("interaction") placed at a specific run-of-show
 * segment. Generalizes what used to be 3 fixed named slots (Monday poll,
 * Monday trivia, Thursday trivia) into an arbitrary, segment-taggable list —
 * an instructor can add a 4th/5th/Nth question and place it anywhere, the
 * same way `StoryBeatOverride` already works for story beats. `eyebrow`/
 * `title` carry the slide's framing text (e.g. "🔮 Predict" vs "🧭 Architecture
 * challenge") since a generic list-driven renderer can't infer that from the
 * segment alone the way the old hardcoded call sites could. */
export interface InteractionPlacement extends Interaction {
  segment: string;
  eyebrow?: string;
  title?: string;
  /** Guidance shown in the instructor's presenter rail for this specific
   * question (e.g. "do not reveal yet — it pays off later" vs "now reveal").
   * Falls back to a generic tip if omitted. */
  presenterTip?: string;
}

export interface CountAndOverride<T> {
  enabled: boolean;
  /** Cap on how many of this category's slides show, in authored/list order.
   * null = no cap (show all). */
  max: number | null;
  /** Full replacement set. null = use the authored defaults. */
  overrides: T[] | null;
}

/** A single fixed moment (not a list) — enabled:false removes it entirely;
 * override replaces its content wholesale. Used for the recurring "opening"
 * slides (cold-open, hook, result-preview) that are one-per-class, not an
 * open list like story beats/questions. */
export interface Slot<T> {
  enabled: boolean;
  override: T | null;
}

export interface OpeningCopy { title: string; body: string }
export interface HookCopy { headline: string; caption: string }

export interface CustomDeck {
  html: string;
  guideHtml: string | null;
  /** sha256 of `html` as Studio wrote it, so Studio can tell its own output from a deck
   *  edited by hand since (see weeklyLive/deck/deckGuard.ts). Carried through the merge
   *  below because any kit-config save would otherwise strip it and silently disarm the
   *  guard. Null for a deck written before Studio recorded one. */
  htmlSha256?: string | null;
}

export interface KitConfig {
  storyBeats: CountAndOverride<StoryBeatOverride>;
  /** Live Decision Theater — full-screen poll treatment. When false, theater-
   * flagged interactions render as the normal compact inline poll instead. */
  theaterEnabled: boolean;
  /** Build Bay "you should see" / "stop when" rows. When false, prompts still
   * show (label + copy box + rescue), just without the extra detail rows. */
  buildBayDetail: boolean;
  /** The Build Day "The checkpoints" map slide and the CP0..CPn checkpoint
   * slides that follow it. These are generated from the week's own
   * `buildMap`/`checkpoints` arrays rather than from teach content, so before
   * this toggle existed an instructor who had replaced the whole guided-build
   * with `teach` overrides still had to arrow past a stale checkpoint block
   * mid-class (Week 4, 2026-08-20 — five slides still advertising "8 prompts"
   * after the session had been rebuilt around five). Default true, so every
   * week that has not been rebuilt keeps its checkpoints exactly as authored. */
  checkpointsEnabled: boolean;
  /** Full replacement for the readiness report's source/evidence ledger. Does
   * NOT change the small footer already baked into individual teach slides —
   * only the readiness report's aggregate list, which is the "what am I
   * teaching as fact" review surface. null = use the authored defaults. */
  evidenceOverrides: EvidenceClaim[] | null;

  /** Per-slide presenter commentary, keyed by slide id (`<segmentId>-<index>`,
   * e.g. 'architecture-0', 'deconstruct-900', 'micro-build-950'). Sets that
   * slide's `presenterTip`, which is what the instructor's phone shows on
   * arrival and what `splitScript` turns into the colour-coded set-up screen.
   *
   * Why this exists: most slides in a deck are GENERATED rather than authored
   * — the segment openers, story beats, question slides, the break, the
   * trailer — and each carried one hardcoded tip reused identically every
   * week ("Walk the diagram node by node…"). 22 of Session 12's 38 slides sat
   * on that boilerplate, and nothing in KitConfig could reach them: an
   * instructor could rewrite every teach slide and still land on a segment
   * opener with commentary written for a different week. Ali, 2026-08-31, on
   * the architecture opener: "this slide doesn't have any commentary — that
   * shouldn't happen. ever."
   *
   * Keyed by id rather than added field-by-field to each generator because the
   * ids are already stable and deterministic, so ONE hook covers every slide
   * kind that exists now or later, and a week can author real commentary for
   * any of them with a DB write and no deploy. Unknown ids are ignored, so a
   * key left behind by a since-removed slide is inert rather than a crash.
   * null = every slide keeps its generated tip. */
  slideNotes: Record<string, string> | null;

  /** Deep teaching slides ("Lessons") — the multi-slide substance spliced into
   * each run-of-show segment (body/bullets/code/script/diagram). enabled:false
   * hides every teach slide for this session; max caps how many show, in
   * authored order; overrides fully replaces the authored/generated set for
   * whichever day this session is (a session is always either Architecture
   * Day or Build Day, never both, so no separate day tag is needed). null
   * overrides = use classTeachContent.ts's hand-authored/fan-out-generated
   * defaults for this week+day. */
  teach: CountAndOverride<TeachSlide>;

  /** Copy-ready Claude Code prompts ("Claude Code examples") shown in the
   * guided-build FALLBACK path — i.e. weeks that do NOT yet have deep
   * teaching content authored for guided-build (most weeks besides Week 1 /
   * Orientation). For a week WITH deep teach content, its prompts live inside
   * `teach` overrides instead (each teach slide's own `code` field) — this
   * category has no effect there; the Customize UI surfaces that distinction
   * so it's never a silent no-op. */
  prompts: CountAndOverride<ClassPrompt>;

  /** Survey questions (polls + trivia) — an arbitrary, segment-taggable list.
   * enabled:false removes every question; max caps the total shown; overrides
   * fully replaces the authored defaults (which recreate the 3 questions this
   * class always carried — Monday's predict-then-reveal poll and knowledge
   * check, Thursday's warm-up trivia — as ordinary list entries, so nothing
   * changes visually until an instructor actually adds/edits/removes one). */
  interactions: CountAndOverride<InteractionPlacement>;

  /** A hand-designed deck that replaces the generated one for this session
   * (an Open House, a keynote). ▶ Present serves `html` with the session's
   * live connection injected (see customDeck.ts), and the Teaching guide
   * download serves `guideHtml`. Null = the normal generated deck. */
  customDeck?: CustomDeck | null;

  /** The recurring "opening" moments that repeat in near-identical shape
   * across weeks — the cold-open framing ("By Thursday, this will exist"),
   * Story Mode's optional full-screen hook, and Build Day's result-preview.
   * A named-slot category (not a list) since each is exactly one moment per
   * class, not something an instructor adds more of. */
  opening: {
    coldOpen: Slot<OpeningCopy>;
    /** Monday-only; the authored default is often null (not every week has
     * a hook), but an instructor can still enable+override to ADD one to a
     * week that never had one authored. */
    hook: Slot<HookCopy>;
    /** Thursday-only. */
    resultPreview: Slot<OpeningCopy>;
  };
}

const DEFAULT_SLOT = { enabled: true, override: null };

export const DEFAULT_KIT_CONFIG: KitConfig = {
  storyBeats: { enabled: true, max: null, overrides: null },
  theaterEnabled: true,
  buildBayDetail: true,
  checkpointsEnabled: true,
  evidenceOverrides: null,
  slideNotes: null,
  teach: { enabled: true, max: null, overrides: null },
  prompts: { enabled: true, max: null, overrides: null },
  interactions: { enabled: true, max: null, overrides: null },
  customDeck: null,
  opening: {
    coldOpen: { ...DEFAULT_SLOT },
    hook: { ...DEFAULT_SLOT },
    resultPreview: { ...DEFAULT_SLOT },
  },
};

function mergeCountAndOverride<T>(saved: unknown, fallback: CountAndOverride<T>): CountAndOverride<T> {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<CountAndOverride<T>>;
  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : fallback.enabled,
    max: typeof s.max === 'number' ? s.max : fallback.max,
    overrides: Array.isArray(s.overrides) ? s.overrides : fallback.overrides,
  };
}

function mergeSlot<T>(saved: unknown, fallback: Slot<T>): Slot<T> {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<Slot<T>>;
  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : fallback.enabled,
    override: s.override && typeof s.override === 'object' ? (s.override as T) : fallback.override,
  };
}

/** A custom deck only counts when its html is a non-empty string; anything
 * else falls back to the generated deck rather than presenting a blank page. */
function mergeCustomDeck(saved: unknown): CustomDeck | null {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<CustomDeck>;
  if (typeof s.html !== 'string' || !s.html.trim()) return null;
  return { html: s.html, guideHtml: typeof s.guideHtml === 'string' && s.guideHtml.trim() ? s.guideHtml : null, htmlSha256: typeof s.htmlSha256 === 'string' && s.htmlSha256 ? s.htmlSha256 : null };
}

/** Merge a possibly-partial/possibly-null saved config over the defaults —
 * every field is independently optional, so an old/short-saved config never
 * crashes a render; missing pieces just fall back to the default. */
export function mergeKitConfig(saved: unknown): KitConfig {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<KitConfig>;
  const so = (s.opening && typeof s.opening === 'object' ? s.opening : {}) as Partial<KitConfig['opening']>;
  return {
    storyBeats: mergeCountAndOverride(s.storyBeats, DEFAULT_KIT_CONFIG.storyBeats),
    theaterEnabled: typeof s.theaterEnabled === 'boolean' ? s.theaterEnabled : DEFAULT_KIT_CONFIG.theaterEnabled,
    buildBayDetail: typeof s.buildBayDetail === 'boolean' ? s.buildBayDetail : DEFAULT_KIT_CONFIG.buildBayDetail,
    checkpointsEnabled: typeof s.checkpointsEnabled === 'boolean' ? s.checkpointsEnabled : DEFAULT_KIT_CONFIG.checkpointsEnabled,
    evidenceOverrides: Array.isArray(s.evidenceOverrides) ? s.evidenceOverrides : DEFAULT_KIT_CONFIG.evidenceOverrides,
    // Plain object of id -> string. Rejects arrays and null explicitly so a
    // malformed saved config falls back to the generated tips rather than
    // throwing mid-render on a slide the instructor is standing in front of.
    slideNotes: s.slideNotes && typeof s.slideNotes === 'object' && !Array.isArray(s.slideNotes)
      ? (s.slideNotes as Record<string, string>)
      : DEFAULT_KIT_CONFIG.slideNotes,
    teach: mergeCountAndOverride(s.teach, DEFAULT_KIT_CONFIG.teach),
    prompts: mergeCountAndOverride(s.prompts, DEFAULT_KIT_CONFIG.prompts),
    // Backward-compat: a config saved under the old 3-named-slot shape
    // ({ mondayPoll: {...}, mondayTrivia: {...}, thursdayTrivia: {...} })
    // has no `enabled`/`max`/`overrides` fields at all, so it falls through
    // cleanly to the new list defaults rather than crashing or resurrecting
    // the old shape — exactly the discipline this function already existed
    // to guarantee for every other category.
    interactions: mergeCountAndOverride(s.interactions, DEFAULT_KIT_CONFIG.interactions),
    customDeck: mergeCustomDeck(s.customDeck),
    opening: {
      coldOpen: mergeSlot(so.coldOpen, DEFAULT_KIT_CONFIG.opening.coldOpen),
      hook: mergeSlot(so.hook, DEFAULT_KIT_CONFIG.opening.hook),
      resultPreview: mergeSlot(so.resultPreview, DEFAULT_KIT_CONFIG.opening.resultPreview),
    },
  };
}
