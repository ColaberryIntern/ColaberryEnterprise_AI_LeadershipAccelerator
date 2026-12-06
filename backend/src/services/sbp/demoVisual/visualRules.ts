/**
 * demoVisual/visualRules - the thresholds, caps and vocabulary the visual engine obeys. PURE.
 *
 * ## Why the numbers live here and not in the engine
 *
 * `directives/demo-visual-rules.md` is the standing reference a person reads. If the numbers in
 * that document and the numbers in the code are typed twice, they drift, and the document becomes
 * a description of what the engine used to do. These constants are the ones the engine uses and
 * the ones the directive quotes, and `visualPlan.rules.test.ts` reads the directive off disk and
 * fails when a number in it no longer matches the constant beside it.
 *
 * ## Why thresholds exist at all
 *
 * The platform generates demos for thousands of projects in domains nobody has seen. A chart
 * drawn from two data points is not an analysis, it is decoration that implies one. Each minimum
 * below is the point beneath which the picture says less than the table it would replace, so
 * beneath it the engine keeps the table. Each cap is the point beyond which the picture stops
 * being readable, so beyond it the engine shows the most attention-worthy items and a way to
 * reach the rest.
 *
 * These are starting values, as the pack that specified them says. They are named so that tuning
 * them is one edit with a test and a directive line attached, rather than a hunt through a 50 KB
 * HTML file.
 */

/** Minimum work items before a timeline beats a table. One lane is a date, not a timeline. */
export const MIN_TIMELINE_LANES = 2;

/** Minimum timed events before a timeline is worth drawing, when lanes come from events. */
export const MIN_TIMELINE_EVENTS = 4;

/** Minimum rows before a bar chart beats reading the numbers. */
export const MIN_BAR_ROWS = 3;

/** Minimum stages before a funnel is a funnel rather than two numbers. */
export const MIN_FUNNEL_STAGES = 2;

/** Minimum distinct tiers before a stacked tier bar carries information. */
export const MIN_TIER_SEGMENTS = 2;

/** Minimum steps before a path of steps beats a sentence. */
export const MIN_PATH_STEPS = 2;

/**
 * Minimum rows before a band of figures above a table earns its place.
 *
 * One row is not a summary of itself. Two is the point at which "how many, how much, how many
 * are late" says something the rows do not already say at a glance.
 */
export const MIN_KPI_ROWS = 2;

/**
 * Minimum rows carrying an amount before that amount is worth totalling.
 *
 * A total over one filled row is that row with a different label on it, and it reads as a
 * rollup, which is the kind of quiet overstatement this engine exists to refuse.
 */
export const MIN_KPI_SUM_ROWS = 2;

/** At most this many figures in one band. A fifth figure is read as decoration. */
export const MAX_KPI_TILES = 4;

/**
 * Minimum distinct handoffs before the picture says more than the roster beside it.
 *
 * THIS IS ALSO THE ACTOR FLOOR, which is why there is no second constant for one. A handoff is
 * recorded against the unordered PAIR, so two distinct handoffs cannot exist among fewer than
 * three actors. A separate `MIN_ROUTE_ACTORS = 3` stood here until a mutation check found that
 * breaking it changed nothing a test could see: the clause was arithmetic that had already
 * happened. Two is still a handoff and a handoff is still a sentence; three is the first number
 * at which the shape of the thing (a chain, a hub, a loop) is a fact the picture carries and
 * the words beside it would not. That rule is enforced here, once.
 */
export const MIN_ROUTE_HOPS = 2;

/** At most this many boxes in one route. The rest stay in the roster and the log. */
export const MAX_ROUTE_NODES = 8;

/** At most this many headline tiles. Beyond six nobody reads the seventh. */
export const MAX_HEADLINE_TILES = 6;

/** At most this many timeline lanes; the rest are reachable through the table. */
export const MAX_TIMELINE_LANES = 8;

/** At most this many bars in one comparison. */
export const MAX_BAR_ROWS = 12;

/** At most this many funnel stages. */
export const MAX_FUNNEL_STAGES = 8;

/**
 * A text field longer than this is quoted, never charted or truncated into a cell.
 *
 * Applies to the VALUE, not the field name: the same field can be short in one row and a
 * paragraph in another, and the decision is about what is actually there.
 */
export const QUOTE_BLOCK_MIN_CHARS = 120;

/**
 * Field types the contract defines. Mirrored here because `screens` and `entities` arrive as
 * `unknown` from the Zod schema, so the reader has to decide what it is looking at from strings.
 */
export const FIELD_TYPES = [
  'text', 'date', 'time', 'datetime', 'number', 'enum', 'ref', 'meter', 'bool', 'who', 'private',
  // `money` is an amount with a currency and `geo` is a place. Both are new, and both had to be
  // added HERE as well: this list is how a reader decides what an `unknown` field is, so a kind
  // missing from it is a kind the visual layer cannot see at all.
  'money', 'geo',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Field types that carry a moment in time, used to find a work item's start and end. */
export const TIME_FIELD_TYPES: ReadonlyArray<FieldType> = ['date', 'time', 'datetime'];

/**
 * Every visual the plan can ask for. The engine implements exactly these and nothing else, so a
 * new picture is a change here first, which is what keeps the directive able to list them all.
 */
export const VISUAL_KINDS = [
  'timeline',
  'target_bar',
  'status_pills',
  'funnel',
  'step_path',
  'comparison_bars',
  'matrix',
  'decision_cards',
  'actor_summary',
  'quote_block',
  /*
   * A BAND OF FIGURES above whatever else the screen draws.
   *
   * Added because every other kind in this list answers "what happened" and none of them
   * answers "how are we doing". A screen of six rows carrying six amounts never said what the
   * six amounts came to, and the screen that held five checked calculations was four fifths
   * empty space. Both are failures of the same missing kind.
   *
   * Every figure in a band is COUNTED OR ADDED FROM THE ROWS ON THE SAME SCREEN, never read
   * from a field a producer was asked to state and usually did not. That is the whole design
   * constraint: a reader can recount any tile against the table beneath it, so the band cannot
   * drift from the page it sits on and cannot carry a number the page does not contain.
   */
  'kpi_band',
  /*
   * WHO HANDS WORK TO WHOM, with the volume on each hop.
   *
   * `actor_summary` says how much each person and agent did. `step_path` follows one work item
   * through its causes. Neither draws the thing between them: the shape of the whole operation,
   * and where the volume falls off along it.
   *
   * On a real client spec that fall-off is the business fact nothing else on the page carries:
   * five packets go out to the project manager, four to the second approver, three to the
   * third, and one reaches the final signature. A roster of counts cannot show that, because
   * the number that matters is on the ARROW rather than on either box.
   */
  'route_map',
] as const;
export type VisualKind = (typeof VISUAL_KINDS)[number];

/**
 * Why a visual was NOT drawn. Carried in the plan rather than dropped, for two reasons: the tests
 * assert the reason (so "no timeline" cannot pass for the wrong cause), and the engine needs to
 * know which fallback to render in that block's place.
 */
export const SKIP_REASONS = [
  'no_candidate_data',
  'below_minimum',
  'no_variation',
  'private_field',
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/**
 * The figures a band may carry, and the only ones. Each is derivable from the rows the screen
 * already shows, which is why the list is closed: a measure that cannot be recounted against
 * the table beneath it does not belong in a band.
 *
 * - `count`     how many rows there are
 * - `sum`       an amount column added up
 * - `in_state`  how many rows sit in the state the spec itself tones as needing attention
 * - `past_limit` how many rows are over a ceiling the spec states
 * - `oldest`    how long the earliest row has been waiting, measured against the plan's `now`
 */
export const KPI_MEASURES = ['count', 'sum', 'in_state', 'past_limit', 'oldest'] as const;
export type KpiMeasure = (typeof KPI_MEASURES)[number];

/** What the engine draws instead when a visual is skipped. Never "nothing". */
export const FALLBACKS = ['table', 'list', 'facts', 'none'] as const;
export type Fallback = (typeof FALLBACKS)[number];
