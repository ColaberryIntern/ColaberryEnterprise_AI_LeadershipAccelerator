import type { DemoSpec } from '../demoSpec/contract';
import { TIME_FIELD_TYPES, type FieldType } from './visualRules';

/**
 * demoVisual/specReaders - read the loosely-typed half of a demo spec without trusting it. PURE.
 *
 * ## Why this exists
 *
 * `DemoSpecSchema` types `events` precisely and then types `screens`, `entities` and `nav` as
 * `z.record(z.string(), z.unknown())`. That is deliberate (the shapes are the engine's contract,
 * not the persistence contract) but it means everything the visual rules need to inspect arrives
 * as `unknown`, from a document an agent wrote and a student may have edited.
 *
 * So every reader here answers with a narrowed value or omits the thing entirely. None throws.
 * A spec with a malformed entity must still produce a plan for the rest of the spec: refusing the
 * whole demo because one field object is a string would turn a cosmetic flaw into a blank page,
 * and the renderer already has a fallback for every block.
 *
 * ## What it does NOT do
 *
 * It makes no decisions. Nothing here knows what a timeline is or when one is worth drawing;
 * `visualPlan.ts` owns that. Keeping the two apart is what lets the rules be tested against hand
 * written shapes without a spec, and the readers against broken specs without a rule in sight.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export interface FieldView {
  key: string;
  type: FieldType | null;
  unit: string | null;
  /** `max` on a meter, or any stated ceiling a number is measured against. ONE number for the
   *  whole column; a ceiling that differs per row is `maxFrom`. */
  max: number | null;
  warn: number | null;
  /**
   * The key of another field on the SAME entity holding this row's own ceiling.
   *
   * A single `max` says "nobody may exceed thirty". A business more often says "nobody may
   * exceed the number agreed for THIS job", and until this existed the contract could not say
   * that. The live Pay Application demo is the proof: `processing_cycle` declares
   * `planned_working_days` (labelled "Cycle target") with no ceiling, and its producer
   * measured `elapsed_working_days` against a hardcoded `max: 7` instead - a copy of the one
   * sample row's target. A second cycle with a ten-day target would have been drawn against
   * seven. The duplicate was not laziness; it was the only thing the contract could express.
   *
   * It names a field rather than carrying a number because a ceiling the reader cannot see in
   * the table beneath the picture is a threshold nobody declared, which is the one thing this
   * whole module refuses.
   */
  maxFrom: string | null;
  /** The per-row amber line, as a sibling field key. Symmetric with `maxFrom`. */
  warnFrom: string | null;
  /** The entity a `ref` points at. */
  ref: string | null;
  /** enum value -> words, and enum value -> tone. */
  labels: Record<string, string> | null;
  tones: Record<string, string> | null;
  /** Set only on `private`. The field has no value anywhere; this is all that may be shown. */
  shownAs: string | null;
}

export interface ActionView {
  label: string | null;
  when: Record<string, unknown> | null;
}

/**
 * A WAITING PERIOD inside a piece of work, declared by the entity rather than inferred.
 *
 * The reference console draws one under each lane: the span the work occupies, and inside it
 * the window a reply was expected in, solid up to now and dashed past it. Two intervals, one
 * of them a promise the system made.
 *
 * It names two fields the row already carries, because a window invented from the shape of the
 * data would be a deadline nobody agreed to. `from` and `to` are field keys; `label` is what to
 * call it in words.
 */
export interface WindowView {
  from: string;
  to: string;
  label: string | null;
}

export interface EntityView {
  key: string;
  label: string | null;
  plural: string | null;
  /** The field key naming this entity's status, when it declares one. */
  statusField: string | null;
  columns: string[];
  fields: FieldView[];
  rows: Array<Record<string, unknown>>;
  actions: ActionView[];
  /** The waiting period this entity declares, or null. Optional everywhere. */
  window: WindowView | null;
}

function readField(key: string, raw: unknown): FieldView {
  const r = isRecord(raw) ? raw : {};
  const type = str(r.type);
  return {
    key,
    type: (type as FieldType) || null,
    unit: str(r.unit),
    // `target` is not in the v1 contract. It is read here because phase 3 adds it as an optional
    // field and a spec that already carries one should get its reference line today.
    max: num(r.max) ?? num(r.target),
    warn: num(r.warn),
    maxFrom: str(r.max_from),
    warnFrom: str(r.warn_from),
    ref: str(r.ref),
    labels: isRecord(r.labels) ? (r.labels as Record<string, string>) : null,
    tones: isRecord(r.tones) ? (r.tones as Record<string, string>) : null,
    shownAs: str(r.shown_as),
  };
}

function readEntity(key: string, raw: unknown): EntityView | null {
  if (!isRecord(raw)) return null;
  const fieldsRaw = Array.isArray(raw.fields) ? raw.fields : [];
  const fields: FieldView[] = [];
  for (const f of fieldsRaw) {
    const fk = isRecord(f) ? str(f.key) : null;
    if (fk) fields.push(readField(fk, f));
  }
  const rows = Array.isArray(raw.rows) ? raw.rows.filter(isRecord) : [];
  const actionsRaw = Array.isArray(raw.actions) ? raw.actions : [];
  const actions: ActionView[] = actionsRaw.filter(isRecord).map((a) => ({
    label: str(a.label),
    when: isRecord(a.when) ? a.when : null,
  }));
  return {
    key,
    label: str(raw.label),
    plural: str(raw.plural),
    statusField: str(raw.status),
    columns: Array.isArray(raw.columns) ? raw.columns.filter((c): c is string => typeof c === 'string') : [],
    fields,
    rows: rows as Array<Record<string, unknown>>,
    actions,
    window: windowOf(raw.window, fields),
  };
}

/**
 * The declared window, or null.
 *
 * Both ends must name a field the entity actually declares, and both must be fields that carry
 * a time. A window pointing at a field that does not exist is not a window with a typo in it;
 * it is a promise about data that is not there, and drawing it would invent the deadline the
 * whole design refuses to invent.
 */
function windowOf(raw: unknown, fields: FieldView[]): WindowView | null {
  if (!isRecord(raw)) return null;
  const from = str(raw.from);
  const to = str(raw.to);
  if (!from || !to || from === to) return null;
  const timed = (k: string): boolean => fields.some(
    (f) => f.key === k && f.type !== null && TIME_FIELD_TYPES.includes(f.type),
  );
  if (!timed(from) || !timed(to)) return null;
  return { from, to, label: str(raw.label) };
}

export function entitiesOf(spec: DemoSpec): EntityView[] {
  const raw = (spec as { entities?: unknown }).entities;
  if (!isRecord(raw)) return [];
  const out: EntityView[] = [];
  for (const [key, value] of Object.entries(raw)) {
    const entity = readEntity(key, value);
    if (entity) out.push(entity);
  }
  // Sorted by key so the plan is deterministic whatever order the JSONB column came back in.
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export interface ScreenView {
  id: string;
  type: string | null;
  title: string | null;
  entity: string | null;
  /** home screens only: the declared blocks, in the order the spec gives them. */
  blocks: Array<Record<string, unknown>>;
  /**
   * The screen's own narrowing clause, or null.
   *
   * Read here because a block planned for a screen has to be planned against the rows THAT
   * SCREEN SHOWS. A math review screen declaring `{ check_type: 'arithmetic' }` shows five of
   * seventeen checks, and anything counted over all seventeen is a figure the page cannot
   * account for.
   */
  where: Record<string, unknown> | null;
  /** The columns this screen declares, when it narrows the entity's own list. */
  columns: string[];
}

export function screensOf(spec: DemoSpec): ScreenView[] {
  const raw = (spec as { screens?: unknown }).screens;
  if (!isRecord(raw)) return [];
  const out: ScreenView[] = [];
  for (const [id, value] of Object.entries(raw)) {
    if (!isRecord(value)) continue;
    out.push({
      id,
      type: str(value.type),
      title: str(value.title),
      entity: str(value.entity),
      blocks: Array.isArray(value.blocks) ? value.blocks.filter(isRecord) : [],
      where: isRecord(value.where) ? (value.where as Record<string, unknown>) : null,
      columns: Array.isArray(value.columns)
        ? value.columns.filter((c): c is string => typeof c === 'string')
        : [],
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The day a display string with no date of its own is read against. UTC, and taken from the
 * spec itself (its latest event, or the moment it was generated), never from a clock read.
 */
export interface TimeAnchor {
  year: number;
  /** 0 to 11, as `Date.UTC` takes it. */
  month: number;
  day: number;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * `2026-11-22`, with an optional time, optional fractional seconds and an optional zone. The one
 * unambiguous form.
 *
 * The fraction is not optional in practice: `new Date().toISOString()` always writes it, and
 * every `occurred_at` a generator produces comes from there. Leaving it out of this pattern made
 * every event time unplaceable, so a timeline drew its lanes and not one of the marks on them.
 * The tests all passed, because every fixture had been typed by hand without milliseconds.
 */
const ISO_FORM = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
/** `Nov 22`, `Nov 22, 2026`, `November 22, 2026, 1:20 PM`, `Nov 22 1:20 PM`. */
const WORD_FORM = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?(?:,?\s+(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?)?/i;
/** `8:30 AM`, `14:05`, `2:30 PM CST`. A clock with no day, so it needs the anchor. */
const CLOCK_FORM = /^(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?/i;

/** A 12- or 24-hour clock as hours since midnight, or null when the pair cannot be one. */
function hour24(raw: string, meridiem: string | undefined): number | null {
  const h = Number(raw);
  if (!Number.isFinite(h)) return null;
  if (!meridiem) return h >= 0 && h <= 23 ? h : null;
  if (h < 1 || h > 12) return null;
  return (h % 12) + (/p/i.test(meridiem) ? 12 : 0);
}

/**
 * A value as a moment in time, or null when it cannot be one.
 *
 * ## Why this does not use `Date.parse`
 *
 * The contract says date and time fields hold DISPLAY strings, and real generated specs do
 * exactly that: `"8:30 AM CST"`, `"Nov 25"`, `"Nov 22, 1:20 PM"`. Handing those to `Date.parse`
 * looks like it works and is wrong twice over:
 *
 *   - **A missing year becomes 2001.** `Date.parse('Nov 22, 1:20 PM')` returns a real number in
 *     the year 2001, so the rules accept the route, the engine draws lanes 25 years before the
 *     demo's own `now`, and the axis spans a quarter of a century with every lane crushed into
 *     one pixel at the left edge. A silently wrong picture, from a parse that "succeeded".
 *   - **A zoneless time is read in the VIEWER's timezone.** The engine runs in the browser, so
 *     the same demo would place the same bar differently for a client in Denver and in Berlin,
 *     and the tests would pass or fail with the machine's `TZ`.
 *
 * So the forms the contract actually produces are parsed explicitly, as UTC, and anything with
 * no date of its own is read against the spec's own anchor day. A demo has ONE moment by
 * contract, which is what makes that sound rather than a guess.
 *
 * Without an anchor, a yearless or time-only string stays unusable, because placing it would
 * mean inventing the day.
 */
export function instantOf(value: unknown, anchor?: TimeAnchor | null): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const s = value.trim();

  const iso = ISO_FORM.exec(s);
  if (iso) {
    // An explicit zone means the string is already unambiguous, so the platform's own parser
    // owns it. A zoneless one is read as UTC: see the header on why not as local time.
    if (iso[8]) {
      const ms = Date.parse(s);
      return Number.isNaN(ms) ? null : ms;
    }
    return Date.UTC(
      Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]),
      Number(iso[4] || 0), Number(iso[5] || 0), Number(iso[6] || 0),
      Math.round(Number(iso[7] || 0) * 1000),
    );
  }

  const word = WORD_FORM.exec(s);
  if (word) {
    const month = MONTHS.indexOf(word[1].slice(0, 3).toLowerCase());
    const day = Number(word[2]);
    if (month < 0 || day < 1 || day > 31) return null;
    const year = word[3] ? Number(word[3]) : (anchor ? anchor.year : null);
    if (year === null) return null;
    const h = word[4] ? hour24(word[4], word[6]) : 0;
    if (h === null) return null;
    return Date.UTC(year, month, day, h, Number(word[5] || 0));
  }

  const clock = CLOCK_FORM.exec(s);
  if (clock && anchor) {
    const h = hour24(clock[1], clock[3]);
    if (h === null) return null;
    return Date.UTC(anchor.year, anchor.month, anchor.day, h, Number(clock[2]));
  }

  return null;
}

/** The anchor a spec carries in an ISO instant, or null when the string is not one. */
export function anchorOf(isoish: string | null): TimeAnchor | null {
  if (!isoish) return null;
  const ms = instantOf(isoish);
  if (ms === null) return null;
  const d = new Date(ms);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
}

/**
 * A field a number can be measured against: a meter, a number, or an amount of money, each with
 * a stated ceiling.
 *
 * `money` is here because a budget is the clearest thing in any business to measure against a
 * limit, and leaving it out would have made the kind renderable but invisible to every tile and
 * every target bar, which is the quiet half of "we added a field type".
 */
/**
 * The sibling field a `maxFrom` or `warnFrom` points at, when it points at something a number
 * can actually be measured against.
 *
 * A DANGLING REFERENCE RESOLVES TO NO CEILING AT ALL, never to a throw and never to a guess.
 * A spec is a model's output read at request time, so a reference to a field that was renamed
 * must cost at worst one picture; and a ceiling invented to stand in for a broken reference
 * would be precisely the threshold-nobody-declared this module exists to refuse. The author
 * hears about it instead from `visualFieldProblems`, at the door where the spec is written.
 *
 * The source must be an EXPLICITLY numeric field. A `private` field has no value to read, and
 * a field declared as text or enum holding digits is an authoring mistake, not a ceiling; an
 * unset type is left out for the same reason, because "it might be numeric" is how a column
 * of words ends up drawn as a limit.
 */
function siblingLimit(entity: EntityView, key: string | null): FieldView | null {
  if (!key) return null;
  const src = entity.fields.find((f) => f.key === key);
  if (!src) return null;
  return src.type === 'number' || src.type === 'money' || src.type === 'meter' ? src : null;
}

/** True when this field has a ceiling at all: one stated number, or a per-row sibling. */
export function hasCeiling(entity: EntityView, field: FieldView): boolean {
  return field.max !== null || siblingLimit(entity, field.maxFrom) !== null;
}

export function measuredFields(entity: EntityView): FieldView[] {
  return entity.fields.filter(
    (f) => f.type !== 'private' && hasCeiling(entity, f)
      && (f.type === 'meter' || f.type === 'number' || f.type === 'money'),
  );
}

/** Numeric fields with no stated ceiling. Compared against each other rather than a target. */
export function plainNumberFields(entity: EntityView): FieldView[] {
  return entity.fields.filter((f) => f.type === 'number' && !hasCeiling(entity, f));
}

export function enumFields(entity: EntityView): FieldView[] {
  return entity.fields.filter((f) => f.type === 'enum');
}

export function refFields(entity: EntityView): FieldView[] {
  return entity.fields.filter((f) => f.type === 'ref' && f.ref !== null);
}

export function timeFields(entity: EntityView): FieldView[] {
  return entity.fields.filter((f) => f.type !== null && TIME_FIELD_TYPES.includes(f.type));
}

/**
 * How many rows actually carry a usable number for this field.
 *
 * Counted rather than assumed from `rows.length`, because a field declared on an entity is not a
 * field every row fills, and a bar chart of nine rows where four are blank is a chart that lies
 * about its own completeness.
 */
export function rowsWithNumber(entity: EntityView, fieldKey: string): number {
  return entity.rows.filter((r) => num(r[fieldKey]) !== null).length;
}

/** Distinct non-empty values of a field across an entity's rows, in first-seen order. */
export function distinctValues(entity: EntityView, fieldKey: string): string[] {
  const seen: string[] = [];
  for (const row of entity.rows) {
    const v = row[fieldKey];
    const key = typeof v === 'string' || typeof v === 'number' ? String(v) : null;
    if (key !== null && key !== '' && !seen.includes(key)) seen.push(key);
  }
  return seen;
}

/**
 * Amount columns. Separate from `plainNumberFields` because an amount is the one numeric kind
 * that is always worth ADDING UP, and a count of widgets is not.
 */
export function moneyFields(entity: EntityView): FieldView[] {
  return entity.fields.filter((f) => f.type === 'money');
}

/**
 * The total of one column, and how many rows carried a number toward it.
 *
 * The row count is returned alongside the total and is not an optimisation: a total is only
 * honest next to how many rows it came from, because "USD 320,450 across 6" and the same figure
 * "across 2 of 6" are different facts and the tile has to be able to say which.
 */
export function sumOfField(entity: EntityView, fieldKey: string): { total: number; rows: number } {
  let total = 0;
  let rows = 0;
  for (const r of entity.rows) {
    const v = num(r[fieldKey]);
    if (v !== null) { total += v; rows += 1; }
  }
  return { total, rows };
}

/**
 * The state this entity's own spec marks as needing attention, if it marks one.
 *
 * Read from `tones`, never from the words in the value. `attention` outranks `strong` because
 * `strong` is also used for the good end of a scale on some specs, and a band that calls the
 * finished pile the problem pile is worse than a band with one fewer figure.
 *
 * Returns the first match in the field's own declared order, so two attention states on one
 * field resolve the way the spec listed them rather than the way the rows happen to sort.
 */
export function attentionState(entity: EntityView): { field: string; value: string } | null {
  const enums = enumFields(entity);
  const status = enums.find((f) => f.key === entity.statusField) || enums[0];
  if (!status || !status.tones) return null;
  const entries = Object.entries(status.tones);
  const hit = entries.find(([, t]) => t === 'attention') || entries.find(([, t]) => t === 'strong');
  return hit ? { field: status.key, value: hit[0] } : null;
}

/** How many rows sit in one value of one field. */
export function rowsInState(entity: EntityView, fieldKey: string, value: string): number {
  return entity.rows.filter((r) => String(r[fieldKey]) === value).length;
}

/**
 * How many rows are over a stated ceiling, and how many are in the warned band beneath it.
 *
 * `over` is strictly greater than the ceiling and `warned` is at or past `warn` but not yet
 * over, so the two never double-count one row. A field with no `warn` returns `warned: 0`
 * rather than guessing a fraction of the ceiling: an amber band nobody declared is an invented
 * threshold wearing a color.
 *
 * ## Per-row ceilings
 *
 * With `maxFrom`, each row is judged against ITS OWN ceiling, read from the sibling column.
 * Two consequences, both deliberate:
 *
 * A row whose own ceiling is missing or unreadable is SKIPPED, exactly like a row with no
 * value. It is not counted as under the line. "Nobody is late" and "we could not tell whether
 * anybody is late" are different facts, and only the first of them is worth a tile.
 *
 * An absolute `warn` is IGNORED once the ceiling is per row, and amber then comes only from
 * `warnFrom`. An amber line fixed at eight, applied to rows whose ceilings are seven and
 * seven hundred, is not a cautious reading of the data; it is a threshold nobody declared
 * wearing a color, which is the thing the paragraph above refuses. `visualFieldProblems`
 * reports the dead `warn` so the author is told rather than left to wonder.
 */
export function rowsPastLimit(entity: EntityView, field: FieldView): { over: number; warned: number } {
  const perRowMax = siblingLimit(entity, field.maxFrom);
  const perRowWarn = perRowMax ? siblingLimit(entity, field.warnFrom) : null;
  if (field.max === null && perRowMax === null) return { over: 0, warned: 0 };
  let over = 0;
  let warned = 0;
  for (const r of entity.rows) {
    const v = num(r[field.key]);
    if (v === null) continue;
    const limit = perRowMax ? num(r[perRowMax.key]) : field.max;
    if (limit === null) continue;
    const warnAt = perRowMax ? (perRowWarn ? num(r[perRowWarn.key]) : null) : field.warn;
    if (v > limit) over += 1;
    else if (warnAt !== null && v >= warnAt) warned += 1;
  }
  return { over, warned };
}

/**
 * The earliest placeable moment on any row, with the field it came from.
 *
 * Used for "how long has the oldest one been waiting", which is the question a table of
 * timestamps never answers however long a reader stares at it. Null when nothing on the entity
 * can be placed against the anchor, which is the honest result rather than a zero.
 */
export function earliestInstant(
  entity: EntityView,
  anchor: TimeAnchor | null,
): { at: number; field: string; rows: number } | null {
  let best: { at: number; field: string; rows: number } | null = null;
  for (const f of timeFields(entity)) {
    let count = 0;
    let min: number | null = null;
    for (const r of entity.rows) {
      const t = instantOf(r[f.key], anchor);
      if (t === null) continue;
      count += 1;
      if (min === null || t < min) min = t;
    }
    if (min !== null && (best === null || min < best.at)) best = { at: min, field: f.key, rows: count };
  }
  return best;
}

/**
 * The rows one screen actually shows, after its own narrowing clause.
 *
 * Mirrors the engine's `matches`: a scalar must equal, an array must contain. Kept here in the
 * pure layer rather than left to the renderer, because a figure counted over rows the reader
 * cannot see is wrong in the plan, and a test should be able to see that it is wrong.
 */
export function rowsOnScreen(
  entity: EntityView,
  where: Record<string, unknown> | null,
): Array<Record<string, unknown>> {
  if (!where || !Object.keys(where).length) return entity.rows;
  return entity.rows.filter((row) => Object.entries(where).every(([k, w]) => (
    Array.isArray(w) ? w.includes(row[k]) : row[k] === w
  )));
}

/** The same entity, seen through one screen's narrowing clause. */
export function entityOnScreen(
  entity: EntityView,
  where: Record<string, unknown> | null,
): EntityView {
  const rows = rowsOnScreen(entity, where);
  return rows === entity.rows ? entity : { ...entity, rows };
}

export { isRecord, num, str };
