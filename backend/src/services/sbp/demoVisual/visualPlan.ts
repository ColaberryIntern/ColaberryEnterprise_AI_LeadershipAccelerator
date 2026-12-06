import type { DemoSpec, DemoEvent } from '../demoSpec/contract';
import {
  MAX_BAR_ROWS, MAX_FUNNEL_STAGES, MAX_HEADLINE_TILES, MAX_TIMELINE_LANES,
  MIN_BAR_ROWS, MIN_FUNNEL_STAGES, MIN_PATH_STEPS, MIN_TIER_SEGMENTS,
  MIN_TIMELINE_EVENTS, MIN_TIMELINE_LANES, QUOTE_BLOCK_MIN_CHARS, TIME_FIELD_TYPES,
  MAX_KPI_TILES, MIN_KPI_ROWS, MIN_KPI_SUM_ROWS,
  MAX_ROUTE_NODES, MIN_ROUTE_HOPS,
  type Fallback, type KpiMeasure, type SkipReason, type VisualKind,
} from './visualRules';
import {
  anchorOf, attentionState, distinctValues, earliestInstant, entityOnScreen, enumFields,
  entitiesOf, instantOf,
  measuredFields, moneyFields, plainNumberFields, refFields, rowsInState, rowsPastLimit,
  rowsWithNumber, screensOf, sumOfField, timeFields,
  type EntityView, type TimeAnchor,
} from './specReaders';

/**
 * demoVisual/visualPlan - decide what the demo DRAWS, from the shape of the data alone. PURE.
 *
 * ## The one idea
 *
 * The engine must not know what a dental practice is, or a sales pipeline, or a maintenance
 * queue. It renders thousands of projects in domains nobody has seen. So nothing here reads a
 * domain word: every decision is made from field TYPES, reference structure, enum variation,
 * timestamps and event causality. Give it a shift-coverage spec and it finds a timeline because
 * work items carry two times and events group by `work_id`, not because it knows what a shift is.
 *
 * ## Why a plan rather than drawing directly
 *
 * This function returns a description and touches no DOM, which buys three things. It can be unit
 * tested against many specs without a browser. The engine stays a renderer, so a layout change
 * cannot quietly change which chart appears. And the reasons a visual was REFUSED survive into
 * the output, so a missing timeline can be told apart from a timeline that was never earned.
 *
 * ## Refusals are first-class
 *
 * Every block that is not drawn is recorded with a reason and the fallback that replaces it. The
 * guard that matters most at scale is this: a picture drawn from too little data says less than
 * the table it replaced while implying more. Beneath a threshold the table stays.
 *
 * ## Determinism
 *
 * Same spec in, same plan out. Entities and screens are sorted by key, `now` is the latest event
 * time in the spec and never a clock read, and nothing samples or randomises. A demo that renders
 * differently on two loads cannot be reviewed.
 */

export interface VisualBlock {
  kind: VisualKind;
  /** Entity key this draws from, or null for blocks built from `events`. */
  entity: string | null;
  /** Field keys the block reads. Always from the spec, never invented. */
  fields: string[];
  /** Stable ids of the rows or groups drawn, after any cap is applied. */
  items: string[];
  /** Set when a cap trimmed the block, so the engine can offer the table for the rest. */
  capped: { shown: number; total: number } | null;
  /**
   * A waiting period to draw INSIDE each lane, when the entity declares one and it can be
   * placed. Present only on a timeline drawn from rows: a window belongs to a work item, and
   * lanes built from event ids have no row to take it from.
   */
  window?: { from: string; to: string; label: string | null };
  /** The figures a `kpi_band` carries, in reading order. Set on that kind and no other. */
  tiles?: KpiTile[];
  /** The boxes and arrows a `route_map` draws. Set on that kind and no other. */
  route?: { nodes: RouteNode[]; hops: RouteHop[] };
}

/** One person or agent on the route. */
export interface RouteNode {
  id: string;
  label: string;
  kind: 'agent' | 'human' | 'system';
  /**
   * Work items whose last recorded event was this actor's, so nothing happened after.
   *
   * Deliberately not called "stuck". The engine cannot tell waiting from finished, and a box
   * that accuses the final approver of sitting on work they in fact signed would be the
   * picture inventing a judgement out of an absence.
   */
  resting: number;
}

/**
 * One pair of actors, with the traffic between them.
 *
 * `from` and `to` are set by WHICHEVER DIRECTION HAPPENED FIRST, which is derivable from the
 * timestamps and needs nobody to declare a direction. `back` then counts the return trips. A
 * pair that only ever goes one way has `back: 0`, and a pair that goes out and comes home is
 * drawn as a round trip rather than as two arrows, because two arrows between the same two
 * boxes reads as two different routes.
 */
export interface RouteHop {
  from: string;
  to: string;
  out: number;
  back: number;
}

/**
 * One figure in a band.
 *
 * `from` is not a caption. It is the recount instruction: the words a reader follows to arrive
 * at `figure` themselves using the table on the same screen. Every tile has to be able to
 * produce one, which is the rule that keeps a band from carrying a number the page does not
 * contain. The tests assert it for exactly that reason.
 */
export interface KpiTile {
  measure: KpiMeasure;
  /** The field read, or null for a plain count of rows. */
  field: string | null;
  /** The value counted, for `in_state`. Null on every other measure. */
  state: string | null;
  /** A count, an amount, or milliseconds waited for `oldest`. */
  figure: number;
  /** Driven by the FIGURE, never by a category. Null where a figure has no good or bad. */
  tone: 'ok' | 'attention' | 'bad' | null;
  /** How to recount this figure from the rows on this screen. */
  from: string;
}

export interface SkippedBlock {
  kind: VisualKind;
  entity: string | null;
  reason: SkipReason;
  fallback: Fallback;
  /** The measurement that failed, so a test can assert the cause rather than the absence. */
  detail: string;
}

export interface ScreenPlan {
  screen: string;
  type: string | null;
  blocks: VisualBlock[];
  skipped: SkippedBlock[];
}

export interface VisualPlanResult {
  version: 1;
  /** The latest event time in the spec. The engine's "now" line. Null when there are no events. */
  now: string | null;
  /**
   * The day the spec's own display strings are read against, so `"8:30 AM"` can be placed on a
   * timeline at all. The ENGINE reads this too, which is the point: one anchor for the rules and
   * the renderer means a lane and the mark on it cannot disagree about what day it is.
   */
  anchor: TimeAnchor | null;
  /** The entity most work refers to, if any. The timeline's lanes come from it. */
  primaryWorkEntity: string | null;
  screens: ScreenPlan[];
  /** Blocks that belong to the whole demo rather than one screen. */
  global: VisualBlock[];
  globalSkipped: SkippedBlock[];
}

/* ------------------------------------------------------------------ small helpers */

const byCountDesc = (a: { n: number }, b: { n: number }): number => b.n - a.n;

function latestEventTime(events: ReadonlyArray<DemoEvent>): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const e of events) {
    const ms = instantOf(e.occurred_at) ?? NaN;
    // An unparseable timestamp is compared as a string rather than dropped: a spec using a
    // display time is still ordered, just not arithmetically.
    const value = Number.isNaN(ms) ? -Infinity : ms;
    if (value > bestMs || (best === null && Number.isNaN(ms))) {
      if (!Number.isNaN(ms) || best === null) { best = e.occurred_at; bestMs = value; }
    }
  }
  return best;
}

function cap<T>(items: T[], max: number): { items: T[]; capped: { shown: number; total: number } | null } {
  if (items.length <= max) return { items, capped: null };
  return { items: items.slice(0, max), capped: { shown: max, total: items.length } };
}

/**
 * Which entity is the work the demo is about?
 *
 * Scored, not guessed: an entity earns points for every event whose `work_id` matches one of its
 * row ids, and for every OTHER entity that points at it through a `ref` field. That is the
 * structural definition of "the thing the work is about" and it holds in any domain. Ties break
 * on the entity key so the answer is stable.
 */
export function primaryWorkEntity(entities: EntityView[], events: ReadonlyArray<DemoEvent>): string | null {
  if (!entities.length) return null;
  const scores = entities.map((e) => {
    const ids = new Set(e.rows.map((r) => String(r.id)));
    const fromEvents = events.filter((ev) => ids.has(rowIdFor(ev.work_id, e.key))).length;
    const fromRefs = entities
      .filter((other) => other.key !== e.key)
      .reduce((n, other) => n + refFields(other).filter((f) => f.ref === e.key).length, 0);
    return { key: e.key, n: fromEvents + fromRefs };
  });
  const ranked = [...scores].sort((a, b) => (b.n - a.n) || a.key.localeCompare(b.key));
  return ranked[0] && ranked[0].n > 0 ? ranked[0].key : null;
}

/**
 * The row id a work id names, for one entity.
 *
 * The contract says `work_id` is a row's own id, and generated specs have written
 * `<table>-<row id>` ("gap-lark") instead. Scored as a raw string, such an event counted for
 * nothing: the entity its work is about lost every point it should have earned, another entity
 * won on inbound references alone, and the timeline was then planned from the wrong entity.
 *
 * Only a prefix equal to THIS entity's key is stripped, so an id that merely contains a hyphen
 * is left alone and no row is invented. The engine performs the same reduction when it matches
 * marks to lanes; the two must agree or the lanes and the marks come from different answers.
 */
function rowIdFor(workId: string, entityKey: string): string {
  const prefix = `${entityKey}-`;
  return workId.startsWith(prefix) ? workId.slice(prefix.length) : workId;
}

/* ------------------------------------------------------------------ the detections */

function planTimeline(
  entities: EntityView[], events: ReadonlyArray<DemoEvent>, primary: string | null,
  anchor: TimeAnchor | null,
): VisualBlock | SkippedBlock {
  const entity = entities.find((e) => e.key === primary) || null;

  // Route 1: work items that carry two or more times of their own.
  if (entity) {
    const times = timeFields(entity);
    if (times.length >= 2) {
      /*
       * Counted on values that are USABLE as instants, not on values that are merely present.
       * `date`, `time` and `datetime` hold display strings by contract ("8:30 AM CST"), so a row
       * can declare four time fields and still give a timeline nothing to place. Requiring the
       * value to parse is what lets this fall through to the events route when the row cannot
       * support a lane.
       *
       * The anchor is what makes a bare clock usable: "8:30 AM" to "2:30 PM" is a real span once
       * the spec's own day is known, and that pair is the commonest shape a work item has.
       */
      const lanes = entity.rows.filter(
        (r) => times.filter((f) => instantOf(r[f.key], anchor) !== null).length >= 2,
      );
      if (lanes.length >= MIN_TIMELINE_LANES) {
        const usable = times.filter((f) => lanes.some((r) => instantOf(r[f.key], anchor) !== null));
        /*
         * The engine reads fields[0] and fields[1] as the start and the end of a lane, so WHICH
         * two matters. Taking the first two in declaration order gave `shift_date` and
         * `starts_at` on a real spec: a bar from midnight to half past eight, which is a true
         * picture of nothing anybody asked about.
         *
         * A span is written as a PAIR OF THE SAME TYPE in every schema: `starts_at`/`ends_at`,
         * `opened_on`/`closed_on`. That is structural, so it holds in a domain this has never
         * seen, and it needs no field name to be recognised. Only when no type has two usable
         * fields does the first-two rule stand in, which is better than refusing to draw.
         */
        const sameType = TIME_FIELD_TYPES
          .map((t) => usable.filter((f) => f.type === t))
          .find((group) => group.length >= 2);
        const pair = (sameType || usable).slice(0, 2);
        const { items, capped } = cap(lanes.map((r) => String(r.id)), MAX_TIMELINE_LANES);
        /*
         * The window is carried only when it can actually be PLACED on at least one lane that
         * is being drawn. A declaration whose ends never resolve to instants would have the
         * engine reserve room under every bar for a line it then cannot draw.
         */
        const w = entity.window;
        const placeable = w !== null && lanes.some(
          (r) => instantOf(r[w.from], anchor) !== null && instantOf(r[w.to], anchor) !== null,
        );
        return {
          kind: 'timeline', entity: entity.key,
          fields: pair.map((f) => f.key), items, capped,
          ...(placeable && w ? { window: { from: w.from, to: w.to, label: w.label } } : {}),
        };
      }
    }
  }

  /*
   * Route 2: lanes from the events themselves, grouped by the work they belong to.
   *
   * Counted on events that can be PLACED, for the same reason route 1 is: `occurred_at` is an
   * instant by contract, but a spec that writes a display time there would otherwise commit this
   * route to lanes the engine then draws with no marks and no bar, which is an empty chart where
   * a table used to be.
   */
  const timed = events.filter((e) => instantOf(e.occurred_at, anchor) !== null);
  const workIds = Array.from(new Set(timed.map((e) => e.work_id))).sort();
  if (timed.length >= MIN_TIMELINE_EVENTS && workIds.length >= MIN_TIMELINE_LANES) {
    const { items, capped } = cap(workIds, MAX_TIMELINE_LANES);
    return { kind: 'timeline', entity: primary, fields: ['work_id', 'occurred_at'], items, capped };
  }

  return {
    kind: 'timeline', entity: primary, reason: 'below_minimum', fallback: 'table',
    detail: `${workIds.length} work ids and ${timed.length} placeable events of ${events.length}; needs ${MIN_TIMELINE_LANES} lanes or ${MIN_TIMELINE_EVENTS} events`,
  };
}

/**
 * A BAND OF FIGURES above the screen's own content: how many, how much, how many are late.
 *
 * ## Why this kind exists
 *
 * Every other kind in the engine answers "what happened". A list of six pay applications
 * carrying six amounts never said what the six came to. A screen of five checked calculations
 * was four fifths white space. Neither is a layout fault: no kind in the engine was asking the
 * question a person actually opens the screen with, which is how it is going.
 *
 * ## Why the figures are DERIVED and not read from the spec
 *
 * The producer brief already asks for ceilings, targets and units. Measured across two real
 * client specs, three fields out of a hundred and forty one carried one. An instruction a
 * producer follows two percent of the time is not a mechanism, so this band asks the spec for
 * nothing. It counts and adds the rows that are already on the screen, which is a thing the
 * engine can always do and can always be checked on.
 *
 * Where a ceiling IS stated, `past_limit` uses it. That is the one figure that gets better when
 * a producer does what the brief asks, and it is absent rather than invented when they do not.
 *
 * ## Tone comes from the figure
 *
 * `status_pills` colors a tile because of which category it is. A band colors a tile because of
 * what its number IS: a nonzero count of work in the attention state is bad, a zero is fine,
 * and a total has no tone at all. That is the difference between color as a label and color as
 * a reading, and it is the only reason a band is worth adding above a table that already shows
 * the same rows.
 *
 * @param skipInState true on a screen that already draws per-status counts, so a reader is not
 *   handed the same number twice in two shapes. Decided HERE rather than in the renderer: a
 *   duplicate figure is a fact about the plan, and a test can see it.
 */
/**
 * THE SHAPE OF THE OPERATION: who hands work to whom, and how much falls off along the way.
 *
 * Built from the event stream alone. For each work item the events are put in time order, and
 * every point where the actor changes is one handoff. Nothing here reads a role name, a title or
 * a domain word: a hub is a hub because traffic converges on it, and an approval chain narrows
 * because fewer items reach each rung, both of which are counts.
 *
 * ## Why this is not `step_path` or `actor_summary`
 *
 * `step_path` follows ONE work item through its causes. `actor_summary` counts what each actor
 * did. The number this draws is on neither box: it is on the ARROW, and it is the one a person
 * running the operation asks for. Five packets reach the project manager, four the second
 * approver, three the third, and one the final signature. No roster shows that.
 *
 * ## Direction is read off the clock, never guessed
 *
 * The first time a pair exchanges work sets which way the arrow points. Return traffic is
 * counted on the same arrow rather than drawn as a second one, because an operation where work
 * goes out for a decision and comes back is one route, not two.
 */
function planRouteMap(events: DemoEvent[], anchor: TimeAnchor | null): VisualBlock | SkippedBlock {
  const placeable = events
    .map((e) => ({ e, at: instantOf(e.occurred_at, anchor) }))
    .filter((x) => x.at !== null) as Array<{ e: DemoEvent; at: number }>;

  const byWork = new Map<string, Array<{ e: DemoEvent; at: number }>>();
  for (const x of placeable) {
    const list = byWork.get(x.e.work_id) || [];
    list.push(x);
    byWork.set(x.e.work_id, list);
  }

  const seen = new Map<string, RouteNode>();
  const resting = new Map<string, number>();
  const pairs = new Map<string, { from: string; to: string; out: number; back: number }>();
  const traffic = new Map<string, number>();

  const note = (e: DemoEvent): string => {
    const id = String(e.actor.id);
    if (!seen.has(id)) {
      const kind = e.actor.type === 'human' ? 'human' : e.actor.type === 'system' ? 'system' : 'agent';
      seen.set(id, { id, label: String(e.actor.label || id), kind, resting: 0 });
    }
    return id;
  };

  for (const workId of Array.from(byWork.keys()).sort()) {
    const list = byWork.get(workId)!;
    // Ties broken on event_id so two events on the same instant order the same way every run.
    list.sort((a, b) => (a.at - b.at) || a.e.event_id.localeCompare(b.e.event_id));
    let prev: string | null = null;
    for (const x of list) {
      const id = note(x.e);
      if (prev !== null && prev !== id) {
        const key = [prev, id].sort().join(' ');
        const hop = pairs.get(key);
        if (!hop) pairs.set(key, { from: prev, to: id, out: 1, back: 0 });
        else if (hop.from === prev) hop.out += 1;
        else hop.back += 1;
        traffic.set(prev, (traffic.get(prev) || 0) + 1);
        traffic.set(id, (traffic.get(id) || 0) + 1);
      }
      prev = id;
    }
    if (prev !== null) resting.set(prev, (resting.get(prev) || 0) + 1);
  }

  const hops = Array.from(pairs.values());
  /*
   * ONE FLOOR, not two. A handoff is recorded against the unordered pair, so two distinct
   * handoffs cannot exist among fewer than three actors: the actor floor is arithmetic that has
   * already happened by the time this line runs. It was a second clause here until a mutation
   * check showed that breaking it changed nothing any test could see. The refusal still reports
   * the actor count, because that is the number a producer looking at a refused route wants.
   */
  if (hops.length < MIN_ROUTE_HOPS) {
    return {
      kind: 'route_map', entity: null, reason: 'below_minimum', fallback: 'list',
      detail: `${seen.size} actors and ${hops.length} handoffs; needs ${MIN_ROUTE_HOPS} handoffs`,
    };
  }

  /*
   * Ordered by FIRST APPEARANCE, which is the order the work moves rather than the order the
   * counts happen to rank. Sorting by volume put the busiest hub first and made a chain that
   * starts somewhere look like one that starts in the middle.
   */
  let nodes = Array.from(seen.values());
  for (const n of nodes) n.resting = resting.get(n.id) || 0;

  let capped: { shown: number; total: number } | null = null;
  if (nodes.length > MAX_ROUTE_NODES) {
    const total = nodes.length;
    const busiest = new Set(
      [...nodes]
        .sort((a, b) => (traffic.get(b.id) || 0) - (traffic.get(a.id) || 0) || a.id.localeCompare(b.id))
        .slice(0, MAX_ROUTE_NODES)
        .map((n) => n.id),
    );
    nodes = nodes.filter((n) => busiest.has(n.id));
    capped = { shown: nodes.length, total };
  }
  const kept = new Set(nodes.map((n) => n.id));
  const drawn = hops.filter((h) => kept.has(h.from) && kept.has(h.to));

  return {
    kind: 'route_map',
    entity: null,
    fields: ['work_id', 'occurred_at'],
    items: nodes.map((n) => n.id),
    capped,
    route: { nodes, hops: drawn },
  };
}

function planKpiBand(
  entity: EntityView,
  anchor: TimeAnchor | null,
  now: string | null,
  skipInState: boolean,
  shownColumns: string[],
): VisualBlock | SkippedBlock {
  if (entity.rows.length < MIN_KPI_ROWS) {
    return {
      kind: 'kpi_band', entity: entity.key, reason: 'below_minimum', fallback: 'none',
      detail: `${entity.rows.length} rows; needs ${MIN_KPI_ROWS} before a summary says more than the rows`,
    };
  }

  const noun = entity.plural || entity.label || entity.key;
  const tiles: KpiTile[] = [];
  const fields: string[] = [];

  // The denominator, first, because every other figure on the band is read against it.
  tiles.push({
    measure: 'count', field: null, state: null, figure: entity.rows.length, tone: null,
    from: `count the rows of ${noun}`,
  });

  if (!skipInState) {
    const att = attentionState(entity);
    if (att) {
      const n = rowsInState(entity, att.field, att.value);
      fields.push(att.field);
      tiles.push({
        measure: 'in_state', field: att.field, state: att.value, figure: n,
        tone: n > 0 ? 'bad' : 'ok',
        from: `count the rows whose ${att.field} is "${att.value}"`,
      });
    }
  }

  for (const f of measuredFields(entity)) {
    const { over, warned } = rowsPastLimit(entity, f);
    if (over === 0 && warned === 0) continue;
    fields.push(f.key);
    tiles.push({
      measure: 'past_limit', field: f.key, state: null, figure: over,
      tone: over > 0 ? 'bad' : 'attention',
      from: `count the rows whose ${f.key} is over ${f.max}`,
    });
  }

  /*
   * ONLY AMOUNTS THE SCREEN ACTUALLY SHOWS.
   *
   * The pay applications screen lists `current payment due` and carries two other amounts on
   * the entity. The band totalled the contract sum, printed "add the contract_total column",
   * and the reader looking for that column could not find it. The recount line is the band's
   * whole warrant, so a figure a reader cannot follow on the page they are on is the wrong
   * figure however interesting it is, and the column they CAN follow is usually the one the
   * screen chose to show for the same reason.
   *
   * A screen that declares no columns of its own shows the entity's, and then every amount is
   * on the page and every one of them is fair game.
   */
  const visible = shownColumns.length ? shownColumns : entity.columns;
  const amounts = visible.length
    ? moneyFields(entity).filter((f) => visible.includes(f.key))
    : moneyFields(entity);
  for (const f of amounts) {
    const { total, rows } = sumOfField(entity, f.key);
    if (rows < MIN_KPI_SUM_ROWS) continue;
    fields.push(f.key);
    tiles.push({
      measure: 'sum', field: f.key, state: null, figure: total, tone: null,
      from: `add the ${f.key} column across ${rows} of ${entity.rows.length} rows`,
    });
  }

  const nowAt = instantOf(now, anchor);
  const earliest = nowAt === null ? null : earliestInstant(entity, anchor);
  if (earliest && nowAt !== null && nowAt > earliest.at) {
    fields.push(earliest.field);
    tiles.push({
      measure: 'oldest', field: earliest.field, state: null, figure: nowAt - earliest.at,
      /*
       * No tone. A duration is neither good nor bad until something states the line it is
       * measured against, and this band will not invent that line to get a red tile.
       */
      tone: null,
      from: `the earliest ${earliest.field} of ${earliest.rows} rows, measured against now`,
    });
  }

  /*
   * A band of one figure is the row count with a border around it, which is noise above a table
   * that already shows the rows. Two is the point at which the figures relate to each other.
   */
  if (tiles.length < 2) {
    return {
      kind: 'kpi_band', entity: entity.key, reason: 'no_candidate_data', fallback: 'none',
      detail: 'only a row count could be derived; no attention state, no stated ceiling, no amount column and no placeable time',
    };
  }

  const shown = tiles.slice(0, MAX_KPI_TILES);
  return {
    kind: 'kpi_band',
    entity: entity.key,
    fields: Array.from(new Set(fields)),
    items: shown.map((t) => (t.field ? `${t.measure}:${t.field}` : t.measure)),
    capped: tiles.length > shown.length ? { shown: shown.length, total: tiles.length } : null,
    tiles: shown,
  };
}

function planTargetBars(entity: EntityView): VisualBlock | SkippedBlock {
  const measured = measuredFields(entity);
  if (!measured.length) {
    return {
      kind: 'target_bar', entity: entity.key, reason: 'no_candidate_data', fallback: 'table',
      detail: 'no meter field and no number carrying a max or target',
    };
  }
  return {
    kind: 'target_bar', entity: entity.key,
    fields: measured.map((f) => f.key),
    items: entity.rows.map((r) => String(r.id)),
    capped: null,
  };
}

function planComparisonBars(entity: EntityView): VisualBlock | SkippedBlock {
  const candidates = plainNumberFields(entity)
    .map((f) => ({ f, n: rowsWithNumber(entity, f.key) }))
    .filter((c) => c.n >= MIN_BAR_ROWS)
    .sort(byCountDesc);
  if (!candidates.length) {
    const best = plainNumberFields(entity)
      .map((f) => rowsWithNumber(entity, f.key))
      .reduce((m, n) => Math.max(m, n), 0);
    return {
      kind: 'comparison_bars', entity: entity.key, reason: 'below_minimum', fallback: 'table',
      detail: `best numeric field is filled on ${best} rows; needs ${MIN_BAR_ROWS}`,
    };
  }
  const field = candidates[0].f;
  const rows = entity.rows.filter((r) => typeof r[field.key] === 'number').map((r) => String(r.id));
  const { items, capped } = cap(rows, MAX_BAR_ROWS);
  return { kind: 'comparison_bars', entity: entity.key, fields: [field.key], items, capped };
}

function planStatusPills(entity: EntityView): VisualBlock | SkippedBlock {
  const enums = enumFields(entity);
  if (!enums.length) {
    return {
      kind: 'status_pills', entity: entity.key, reason: 'no_candidate_data', fallback: 'table',
      detail: 'no enum field',
    };
  }
  const field = enums.find((f) => f.key === entity.statusField) || enums[0];
  const values = distinctValues(entity, field.key);
  const { items, capped } = cap(values, MAX_HEADLINE_TILES);
  return { kind: 'status_pills', entity: entity.key, fields: [field.key], items, capped };
}

/**
 * A funnel is child rows narrowing through stages. Stages come from the DATA in order of
 * narrowing count, never from a list somebody typed, and a stage set whose counts are all equal
 * is not a funnel: it is a category breakdown wearing a funnel's shape.
 */
function planFunnel(entity: EntityView, workEntity: string | null): VisualBlock | SkippedBlock {
  const pointsAtWork = refFields(entity).some((f) => f.ref === workEntity);
  const enums = enumFields(entity);
  if (!workEntity || !pointsAtWork || !enums.length) {
    return {
      kind: 'funnel', entity: entity.key, reason: 'no_candidate_data', fallback: 'table',
      detail: 'not a child of the work entity, or carries no status enum',
    };
  }
  const field = enums.find((f) => f.key === entity.statusField) || enums[0];
  const counts = distinctValues(entity, field.key)
    .map((v) => ({ v, n: entity.rows.filter((r) => String(r[field.key]) === v).length }))
    .sort(byCountDesc);
  if (counts.length < MIN_FUNNEL_STAGES) {
    return {
      kind: 'funnel', entity: entity.key, reason: 'below_minimum', fallback: 'table',
      detail: `${counts.length} stages; needs ${MIN_FUNNEL_STAGES}`,
    };
  }
  if (counts[0].n === counts[counts.length - 1].n) {
    return {
      kind: 'funnel', entity: entity.key, reason: 'no_variation', fallback: 'table',
      detail: `every stage holds ${counts[0].n} rows, so nothing narrows`,
    };
  }
  const { items, capped } = cap(counts.map((c) => c.v), MAX_FUNNEL_STAGES);
  return { kind: 'funnel', entity: entity.key, fields: [field.key], items, capped };
}

/** A path of steps is a causal chain: events linked by `parent_event_id` inside one `work_id`. */
function planStepPath(events: ReadonlyArray<DemoEvent>): VisualBlock | SkippedBlock {
  const byWork = new Map<string, DemoEvent[]>();
  for (const e of events) {
    const list = byWork.get(e.work_id) || [];
    list.push(e);
    byWork.set(e.work_id, list);
  }
  const chained = Array.from(byWork.entries())
    .map(([work, list]) => ({ work, n: list.filter((e) => e.parent_event_id !== null).length + 1 }))
    .filter((c) => c.n >= MIN_PATH_STEPS)
    .sort((a, b) => (b.n - a.n) || a.work.localeCompare(b.work));
  if (!chained.length) {
    return {
      kind: 'step_path', entity: null, reason: 'below_minimum', fallback: 'list',
      detail: `no work item has ${MIN_PATH_STEPS} causally linked events`,
    };
  }
  return {
    kind: 'step_path', entity: null,
    fields: ['parent_event_id', 'status', 'occurred_at'],
    items: chained.map((c) => c.work), capped: null,
  };
}

/** Rows a person must act on: an entity action with a `when`, and rows that match it. */
function planDecisionCards(entities: EntityView[]): VisualBlock | SkippedBlock {
  const pending: string[] = [];
  const fields = new Set<string>();
  for (const entity of entities) {
    for (const action of entity.actions) {
      if (!action.when) continue;
      for (const [k, v] of Object.entries(action.when)) {
        fields.add(k);
        for (const row of entity.rows) {
          const match = Array.isArray(v) ? v.map(String).includes(String(row[k])) : String(row[k]) === String(v);
          const id = `${entity.key}:${String(row.id)}`;
          if (match && !pending.includes(id)) pending.push(id);
        }
      }
    }
  }
  if (!pending.length) {
    return {
      kind: 'decision_cards', entity: null, reason: 'no_candidate_data', fallback: 'none',
      detail: 'no entity action declares a `when`, or no row matches one',
    };
  }
  return { kind: 'decision_cards', entity: null, fields: [...fields].sort(), items: pending, capped: null };
}

/**
 * Who did what, built from `events` rather than from the plan's roster.
 *
 * Guard 4 of the rules: never show an empty state the data contradicts. The old engine printed
 * "the plan names no agents" on a screen whose own activity log named twelve, because it read
 * `agents` and the scaffold had left it empty.
 */
function planActorSummary(events: ReadonlyArray<DemoEvent>): VisualBlock | SkippedBlock {
  const actors = Array.from(new Set(events.map((e) => e.actor.id))).sort();
  if (!actors.length) {
    return {
      kind: 'actor_summary', entity: null, reason: 'no_candidate_data', fallback: 'none',
      detail: 'the spec records no events, so nobody has acted',
    };
  }
  const tiers = Array.from(new Set(events.map((e) => e.autonomy_tier)));
  return {
    kind: 'actor_summary', entity: null,
    // The tier bar is part of this block only when it would carry information.
    fields: tiers.length >= MIN_TIER_SEGMENTS ? ['actor', 'autonomy_tier'] : ['actor'],
    items: actors, capped: null,
  };
}

/** Long text is quoted, never charted. Decided on the VALUES present, not on the field name. */
function planQuoteBlocks(entity: EntityView): VisualBlock | null {
  const keys = entity.fields
    .filter((f) => f.type === 'text')
    .filter((f) => entity.rows.some((r) => typeof r[f.key] === 'string' && (r[f.key] as string).length >= QUOTE_BLOCK_MIN_CHARS))
    .map((f) => f.key);
  if (!keys.length) return null;
  return { kind: 'quote_block', entity: entity.key, fields: keys, items: [], capped: null };
}

/* ------------------------------------------------------------------ assembly */

function isSkipped(b: VisualBlock | SkippedBlock): b is SkippedBlock {
  return (b as SkippedBlock).reason !== undefined;
}

/**
 * Build the plan.
 *
 * Screens keep the order and types the spec declares; this decides what each one DRAWS, in the
 * analysis order the rules set out (summary before detail on every screen).
 */
export function visualPlan(spec: DemoSpec): VisualPlanResult {
  const entities = entitiesOf(spec);
  const events = spec.events || [];
  const primary = primaryWorkEntity(entities, events);
  const now = latestEventTime(events);
  /*
   * The anchor comes from the spec, in this order: the latest event, then the moment the spec was
   * generated. Both are instants by contract. A spec with neither gets no anchor, and its bare
   * clocks stay unplaceable, which is the honest outcome: placing them would mean inventing a day.
   */
  const anchor = anchorOf(now) || anchorOf((spec.source && spec.source.generated_at) || null);

  const timeline = planTimeline(entities, events, primary, anchor);
  const decisions = planDecisionCards(entities);
  const actors = planActorSummary(events);
  const steps = planStepPath(events);
  const route = planRouteMap(events, anchor);

  const global: VisualBlock[] = [];
  const globalSkipped: SkippedBlock[] = [];
  for (const b of [decisions, actors]) (isSkipped(b) ? globalSkipped : global).push(b as never);

  const screens: ScreenPlan[] = screensOf(spec).map((screen) => {
    const blocks: VisualBlock[] = [];
    const skipped: SkippedBlock[] = [];
    const push = (b: VisualBlock | SkippedBlock): void => {
      if (isSkipped(b)) skipped.push(b); else blocks.push(b);
    };
    const entity = entities.find((e) => e.key === screen.entity) || null;

    if (screen.type === 'home') {
      // Counts first, then measured-against-target, then the one picture of the whole, then what
      // needs a person, and the feed last. That order is the analysis the reader wants.
      const workEntity = entities.find((e) => e.key === primary);
      if (workEntity) push(planStatusPills(workEntity));
      if (workEntity) push(planTargetBars(workEntity));
      push(timeline);
      push(route);
      push(decisions);
      for (const child of entities) push(planFunnel(child, primary));
    } else if (screen.type === 'schedule') {
      /*
       * A COVERAGE BUSINESS IS A CALENDAR, so the timeline is the screen rather than a block on
       * a home page. This deliberately reuses the SAME planned timeline the home screen gets,
       * instead of growing a second lane builder: two ways of deciding what a lane is would
       * drift, and the day they drift the schedule and the home page would disagree about the
       * same shifts.
       *
       * The pills and the bars come first because they are the summary a reader checks before
       * reading the lanes, which is the order the home screen already uses.
       */
      if (entity) push(planStatusPills(entity));
      if (entity) push(planTargetBars(entity));
      /*
       * Planned from the SCREEN'S OWN ENTITY, not from the global primary work entity.
       *
       * `primaryWorkEntity` ranks on events plus INBOUND references, which is the right answer
       * for a home page and the wrong one here: on a real coverage spec the shifts point at an
       * office, so the office outranked the shifts and the schedule drew lanes for the one
       * record that has no times at all. A schedule screen already says what it schedules, so
       * there is nothing to infer.
       */
      push(planTimeline(entities, events, screen.entity || primary, anchor));
    } else if (screen.type === 'monitor') {
      /*
       * A MONITOR IS ABOUT ONE MEASURE AGAINST ONE LIMIT, so the bars are the point rather than a
       * summary above the real content. The pills come with them because "how many are open" and
       * "how many are past the line" are the two counts a watcher reads together.
       *
       * No timeline: a monitor answers what is breaking NOW, and a lane chart of what already
       * happened is a different question on the same screen.
       */
      if (entity) push(planStatusPills(entity));
      if (entity) push(planTargetBars(entity));
    } else if (screen.type === 'list' && entity) {
      push(planTargetBars(entity));
      push(planComparisonBars(entity));
      /*
       * Only on the screen showing the work the events are ABOUT. Events carry a `work_id`, so a
       * path of steps drawn on an unrelated entity's screen is a true picture of the wrong
       * thing: the people list showed how the shifts went, under a heading about the work.
       */
      if (entity.key === primary) push(steps);
      const matrixRefs = refFields(entity);
      if (matrixRefs.length >= 2 && plainNumberFields(entity).length >= 1) {
        blocks.push({
          kind: 'matrix', entity: entity.key,
          fields: [...matrixRefs.slice(0, 2).map((f) => f.key), plainNumberFields(entity)[0].key],
          items: entity.rows.map((r) => String(r.id)), capped: null,
        });
      }
    } else if (screen.type === 'queue') {
      push(decisions);
    } else if (screen.type === 'roster') {
      /*
       * The route goes ABOVE the roster. A roster answers who is involved; the route answers how
       * the work travels between them, and the second question is the one a reader is holding
       * when they open a screen called "who does what".
       */
      push(route);
      push(actors);
    }

    if (entity) {
      const quote = planQuoteBlocks(entity);
      if (quote) blocks.push(quote);
    }

    /*
     * THE BAND GOES FIRST, ON EVERY SCREEN THAT HAS ROWS.
     *
     * Not only on the home page. The screens that read as dry are precisely the ones that are
     * NOT the home page: a list of checked calculations, a log, a roster. None of them had a
     * branch above that put anything over their table, so whatever the table did not say, the
     * screen did not say.
     *
     * Planned LAST and moved to the front, which is not a detail. Whether the band repeats a
     * figure depends on what this screen actually drew, and that is only knowable once the
     * composition above has run. The first version of this decided from the screen's TYPE, and
     * a home screen whose status pills had been refused for want of data then lost its
     * attention count from both places at once. A composition rule that reads a label instead
     * of the result is a rule that is right until the data is thin, which is exactly when a
     * reader needs the figure most.
     *
     * A home screen takes its band from the PRIMARY work entity, because a home page is about
     * the work rather than about whichever entity the screen happens to name.
     */
    const bandSource = screen.type === 'home'
      ? (entities.find((e) => e.key === primary) || entity)
      : entity;
    /*
     * THROUGH THE SCREEN'S OWN NARROWING CLAUSE, which is not a refinement.
     *
     * The first version counted the entity. A math review screen declaring
     * `{ check_type: 'arithmetic' }` shows five of seventeen checks, and the band over it read
     * "17 Verification Checks" above a table of five, with a recount line instructing the
     * reader to count rows that are not on the page. Every figure on such a screen was wrong
     * in the same direction, and the tile that says how to check itself was the proof.
     *
     * A home screen has no clause of its own, so this is the identity there.
     */
    const bandEntity = bandSource ? entityOnScreen(bandSource, screen.where) : null;
    if (bandEntity) {
      const drawsPills = blocks.some((b) => b.kind === 'status_pills' && b.entity === bandEntity.key);
      const band = planKpiBand(bandEntity, anchor, now, drawsPills, screen.columns);
      if (isSkipped(band)) skipped.push(band as SkippedBlock);
      else blocks.unshift(band as VisualBlock);
    }
    return { screen: screen.id, type: screen.type, blocks, skipped };
  });

  return {
    version: 1,
    now,
    anchor,
    primaryWorkEntity: primary,
    screens,
    global,
    globalSkipped,
  };
}
