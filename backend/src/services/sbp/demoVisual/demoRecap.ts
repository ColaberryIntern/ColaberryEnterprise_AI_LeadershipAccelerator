/**
 * demoVisual/demoRecap - the STORY the demo opens with, assembled from its own event stream. PURE.
 *
 * Ali, 4 Dec, on the demos built so far: "The human side has to be about story telling." The rest
 * of this engine draws the operation. Nothing told a reader what happened in it. A person opening
 * a demo met a page of tiles and tables and had to assemble the narrative themselves, which is
 * work, and which they will not do for a tool they are evaluating in ninety seconds.
 *
 * So the demo now opens with three beats in one paragraph: what arrived, what a person decided,
 * and what went wrong and what happened next. That ordering is not a stylistic choice. It is the
 * shape of the claim this whole product makes, which is that the agent carries the volume, the
 * person carries the judgment, and the failures have somewhere to go.
 *
 * ## It is DERIVED, never stated
 *
 * Deliberately, and this is the design decision that matters most here. A `story` field on the
 * spec would have been easier and would have reached nothing: five demos are already published
 * and their specs are frozen in `projects.demo_spec`. A derived recap reaches all five the moment
 * this engine ships, because the engine is composed at build time and the spec is read at load.
 * Nothing has to be regenerated and nobody has to re-approve a link they already shared.
 *
 * It also closes the door the rest of the ladder spent a week closing: a stated story is a claim
 * about the business that the business did not have to prove. `attention_model` and `register`
 * both arrived as prose claims and both now have to be re-derived from the spec's own content
 * before the engine will act on them. A story is the most persuasive claim on the page. It gets
 * the strictest treatment, not an exemption for being prose.
 *
 * ## Three bounds, because a generated narrative is the easiest thing here to fake
 *
 *   1. A FLOOR. Under `MIN_EVENTS_FOR_RECAP` events, or with fewer than `MIN_BEATS` beats that
 *      have something to say, there is NO recap. Not a shorter one, not a hedged one: null, and
 *      the engine draws the page as it did before. A story about four things that happened is a
 *      story; a story about one is a caption pretending to be one.
 *   2. A CEILING. `MAX_RECAP_CHARS`. A paragraph that has to be read is not a cover.
 *   3. PROVENANCE. Every figure the prose states is recorded with where it came from, and
 *      `unprovenNumerals` re-reads the finished prose and reports any numeral that is not one of
 *      them. The engine calls it before it draws and draws nothing if it reports anything, so an
 *      invented number cannot reach a page even if a future edit to this file invents one.
 *
 * That third bound is the one worth the code. "An invented number cannot appear" is a universal
 * negative and no amount of reading proves it; a check that reads the OUTPUT and matches every
 * digit against a recorded source is the only form of that promise that can hold while people
 * keep editing the sentences.
 */
import type { DemoSpec, DemoEvent } from '../demoSpec/contract';
import { entitiesOf, isRecord, str } from './specReaders';

/** A number the prose states, and where a reader can go to recount it. */
export interface Figure {
  value: number;
  /** What it counts, in the prose's own words. */
  of: string;
  /** The locator. A reader following this gets the same number. */
  from: string;
}

export type BeatKey = 'arrived' | 'decided' | 'recovered';

export interface Beat {
  key: BeatKey;
  sentence: string;
  figures: Figure[];
  /**
   * Spec strings this sentence quotes verbatim: an entity's plural, the persona's name.
   *
   * Recorded because a business is allowed digits in its own labels. A clinic called "Clinic 24"
   * puts a 24 in the prose that this module did not compute and must not be blamed for. Without
   * this list `unprovenNumerals` would have to either flag it, which is wrong, or ignore any
   * numeral next to a label, which is a hole. Naming the quoted strings makes it exact.
   */
  quoted: string[];
}

export interface DemoRecap {
  version: 1;
  beats: Beat[];
  /** The three beats joined. What the engine actually prints. */
  paragraph: string;
  /** Every figure in the paragraph, in the order it appears. */
  figures: Figure[];
}

/** Under this many events there is no story, only a caption. */
export const MIN_EVENTS_FOR_RECAP = 4;

/** One beat is an observation. Two is a story with a turn in it. */
export const MIN_BEATS = 2;

/** A cover is read at a glance or it is not a cover. */
export const MAX_RECAP_CHARS = 420;

export const RECAP_BEATS: ReadonlyArray<BeatKey> = ['arrived', 'decided', 'recovered'];

/* ------------------------------------------------------------------ counting, all of it checkable */

const AGENT_ACTED: ReadonlyArray<string> = ['succeeded', 'executing', 'queued'];

interface Counts {
  events: number;
  workItems: number;
  byAgent: number;
  broughtToPerson: number;
  granted: number;
  denied: number;
  pending: number;
  failed: number;
  recovered: number;
  spanDays: number | null;
}

/*
 * Both of these are typed on `DemoEvent`, and both are read defensively anyway.
 *
 * Not belt and braces for its own sake: this module runs in two places. In Node it gets a parsed
 * `DemoSpec`, and in the browser it gets whatever `demo-spec.json` contained, under a type
 * assertion that proves nothing at runtime. An event missing its `approval` object is a spec the
 * contract would have refused, so reaching here means something upstream let it through, and the
 * right answer is a thinner story rather than a page that throws.
 */
const rec = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});

function eventsOf(spec: unknown): DemoEvent[] {
  const raw = isRecord(spec) ? (spec as { events?: unknown }).events : null;
  return Array.isArray(raw) ? (raw.filter((e) => isRecord(e)) as DemoEvent[]) : [];
}

/**
 * The span in whole days, from the earliest event to the latest.
 *
 * Null rather than zero when the stream covers less than a day or carries no readable instant.
 * Zero would print as "over 0 days", and a figure that reads as broken is worse than a sentence
 * that does not mention time.
 */
function spanDaysOf(events: ReadonlyArray<DemoEvent>): number | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const e of events) {
    const ms = Date.parse(String(e.occurred_at));
    if (!Number.isFinite(ms)) continue;
    if (ms < lo) lo = ms;
    if (ms > hi) hi = ms;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const days = Math.floor((hi - lo) / 86400000);
  return days >= 1 ? days : null;
}

function countsOf(events: ReadonlyArray<DemoEvent>): Counts {
  const work = new Set<string>();
  let byAgent = 0;
  let broughtToPerson = 0;
  let granted = 0;
  let denied = 0;
  let pending = 0;
  let failed = 0;
  let recovered = 0;

  for (const e of events) {
    work.add(String(e.work_id));
    const actor = rec(e.actor);
    if (str(actor.type) === 'agent' && AGENT_ACTED.indexOf(String(e.status)) >= 0) byAgent += 1;

    const approval = rec(e.approval);
    if (approval.required === true) broughtToPerson += 1;
    if (str(approval.status) === 'granted') granted += 1;
    if (str(approval.status) === 'denied') denied += 1;
    if (str(approval.status) === 'pending') pending += 1;

    if (e.status === 'failed' || e.status === 'reverted') {
      failed += 1;
      if (str(e.recovery_ref)) recovered += 1;
    }
  }

  return {
    events: events.length,
    workItems: work.size,
    byAgent,
    broughtToPerson,
    granted,
    denied,
    pending,
    failed,
    recovered,
    spanDays: spanDaysOf(events),
  };
}

/* ------------------------------------------------------------------ the beats */

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/*
 * Does this declared plural actually read as a plural?
 *
 * The business writes its own words for its own things and the cover uses them, which is right.
 * But `entities.*.plural` is written by the generator, and on two live client demos it came back
 * singular: `approval.plural = "Approval Record"`, `audit_event.plural = "Activity"`,
 * `quote_delivery.plural = "QuickBooks output"`. The cover printed "7 approval record came
 * through" on the first paragraph a client reads.
 *
 * Detecting English plurals properly is not a thing to attempt here, and this does not try. It is
 * a FALLBACK TRIGGER, not a pluralizer: when the declared plural is indistinguishable from the
 * singular, the sentence uses a neutral noun that always agrees instead. The cost is that a real
 * plural with no "s" ("aircraft", "personnel") is also sent to the fallback, which prints correct
 * English using a different word. Printing the wrong word is better than printing broken grammar
 * on the sentence that introduces the whole demo, and the alternative, inventing a plural for the
 * business, is the thing this engine is not allowed to do.
 */
function readsAsPlural(label: string, pluralForm: string): boolean {
  const a = label.trim().toLowerCase();
  const b = pluralForm.trim().toLowerCase();
  if (!b) return false;
  if (a === b) return false;
  return /(s|es|i|ae|a)$/.test(b);
}

/** What the primary entity is called in plain words, so beat one is about the business. */
function workNoun(spec: DemoSpec, workItems: number): { noun: string; quoted: string[] } {
  const generic = plural(workItems, 'item of work', 'items of work');
  const entities = entitiesOf(spec);
  const first = entities[0];
  if (!first) return { noun: generic, quoted: [] };

  const labelText = str(first.label);
  if (workItems === 1) {
    return labelText ? { noun: labelText.toLowerCase(), quoted: [labelText] } : { noun: generic, quoted: [] };
  }

  const pluralText = str(first.plural);
  // `labelText` can be null (an entity with no label); a missing singular to compare against is
  // not a reason to distrust the plural, so an empty string means "nothing to be identical to".
  if (!pluralText || !readsAsPlural(labelText || '', pluralText)) return { noun: generic, quoted: [] };
  return { noun: pluralText.toLowerCase(), quoted: [pluralText] };
}

function arrivedBeat(spec: DemoSpec, c: Counts): Beat | null {
  if (c.workItems < 1) return null;
  const { noun, quoted } = workNoun(spec, c.workItems);
  const figures: Figure[] = [
    { value: c.workItems, of: noun, from: 'distinct events.work_id' },
    { value: c.byAgent, of: 'actions an agent carried', from: "events where actor.type is agent and status is one of succeeded, executing, queued" },
  ];
  let sentence = `${c.workItems} ${noun} came through, and an agent carried ${c.byAgent} `
    + `${plural(c.byAgent, 'action', 'actions')} on them`;
  if (c.spanDays !== null) {
    figures.push({ value: c.spanDays, of: 'days the stream covers', from: 'events.occurred_at, latest minus earliest' });
    sentence += ` over ${c.spanDays} ${plural(c.spanDays, 'day', 'days')}`;
  }
  return { key: 'arrived', sentence: `${sentence}.`, figures, quoted };
}

function decidedBeat(spec: DemoSpec, c: Counts): Beat | null {
  if (c.broughtToPerson < 1) return null;
  const persona = str(rec(rec(spec.app).persona).name);
  const who = persona || 'a person';
  const figures: Figure[] = [
    { value: c.broughtToPerson, of: 'actions that needed a person', from: 'events where approval.required is true' },
  ];
  /*
   * NOT "N of them". "Them" pointed back at beat one's work items, and this figure counts EVENTS,
   * so on a live client demo the cover read "15 of them needed Jamie Vale" directly after "7
   * approval record came through". Every figure in it was individually recountable, which is why
   * the provenance check passed it: each number was true and the sentence tying them together was
   * not. A count of actions is stated as a count of actions, asserting no relation to beat one
   * that the data does not establish.
   */
  let sentence = `${c.broughtToPerson} ${plural(c.broughtToPerson, 'action', 'actions')} `
    + `needed ${who} rather than the agent`;

  const settled = c.granted + c.denied;
  if (settled > 0) {
    figures.push({ value: c.granted, of: 'approved', from: "events where approval.status is granted" });
    figures.push({ value: c.denied, of: 'turned down', from: "events where approval.status is denied" });
    sentence += `, who approved ${c.granted} and turned down ${c.denied}`;
  }
  if (c.pending > 0) {
    figures.push({ value: c.pending, of: 'still waiting', from: "events where approval.status is pending" });
    sentence += `, with ${c.pending} still waiting`;
  }
  return { key: 'decided', sentence: `${sentence}.`, figures, quoted: persona ? [persona] : [] };
}

function recoveredBeat(_spec: DemoSpec, c: Counts): Beat | null {
  if (c.failed < 1) return null;
  const figures: Figure[] = [
    { value: c.failed, of: 'actions that failed or were reverted', from: 'events where status is failed or reverted' },
    { value: c.recovered, of: 'with a recorded way back', from: 'those events where recovery_ref is set' },
  ];
  /*
   * The honest sentence when nothing recovered, which the first draft did not have. A stream with
   * three failures and no recovery_ref said "3 failed, and 0 had a way back", which reads like a
   * formatting accident. Saying that none of them did is the same fact told as a fact.
   */
  const tail = c.recovered === c.failed
    ? `and every one of them has a recorded way back`
    : (c.recovered === 0
      ? `and none of them records a way back`
      : `and ${c.recovered} of them ${plural(c.recovered, 'records', 'record')} a way back`);
  return {
    key: 'recovered',
    // "2 actions failed or was reverted" shipped: the verb was fixed while the noun was counted.
    sentence: `${c.failed} ${plural(c.failed, 'action', 'actions')} failed or `
      + `${plural(c.failed, 'was', 'were')} reverted, ${tail}.`,
    figures,
    quoted: [],
  };
}

const BUILDERS: Record<BeatKey, (spec: DemoSpec, c: Counts) => Beat | null> = {
  arrived: arrivedBeat,
  decided: decidedBeat,
  recovered: recoveredBeat,
};

/* ------------------------------------------------------------------ the recap */

/**
 * The cover for this demo, or null when the stream has no story in it.
 *
 * Null is a first-class answer and the engine treats it as one. A demo with two events gets the
 * page it got before this module existed, which is the right outcome: padding three beats out of
 * nothing is exactly the theater `designRationale` refuses one directory over, and it would be
 * worse here, because a reader believes a sentence in a way they do not believe a tile.
 */
export function demoRecap(spec: DemoSpec): DemoRecap | null {
  const events = eventsOf(spec);
  if (events.length < MIN_EVENTS_FOR_RECAP) return null;

  const counts = countsOf(events);
  const beats: Beat[] = [];
  for (const key of RECAP_BEATS) {
    const beat = BUILDERS[key](spec, counts);
    if (beat) beats.push(beat);
  }
  if (beats.length < MIN_BEATS) return null;

  const paragraph = beats.map((b) => b.sentence).join(' ');
  if (paragraph.length > MAX_RECAP_CHARS) {
    /*
     * The ceiling drops the LAST beat rather than truncating, and never drops below the floor.
     * Cutting a sentence mid-clause produces prose that looks like a bug, and dropping the first
     * beat would leave a story that starts with its own consequence.
     */
    const trimmed = beats.slice(0, Math.max(MIN_BEATS, beats.length - 1));
    const shorter = trimmed.map((b) => b.sentence).join(' ');
    if (shorter.length > MAX_RECAP_CHARS) return null;
    return {
      version: 1,
      beats: trimmed,
      paragraph: shorter,
      figures: trimmed.flatMap((b) => b.figures),
    };
  }

  return { version: 1, beats, paragraph, figures: beats.flatMap((b) => b.figures) };
}

/* ------------------------------------------------------------------ the provenance check */

const NUMERAL = /\d+/g;

/**
 * Every numeral in the finished prose that no recorded figure accounts for. Empty is the pass.
 *
 * Reads the OUTPUT, not the inputs, and that is the whole point. A check on the inputs proves the
 * counting was right; this proves the sentence says what the counting found. The two come apart
 * the moment somebody edits a template, which is the only way this module will ever be wrong.
 *
 * A numeral is accounted for when it is the decimal form of a recorded figure, or when it occurs
 * inside a spec string the beat quotes. The second clause is not a loophole: the digits in a
 * business's own name are the business's, and flagging them would make the check unusable by
 * exactly the clients most likely to have them.
 */
export function unprovenNumerals(recap: DemoRecap): string[] {
  const proven = new Set<string>();
  for (const f of recap.figures) proven.add(String(f.value));

  const quotedDigits = new Set<string>();
  for (const b of recap.beats) {
    for (const q of b.quoted) {
      const found = q.match(NUMERAL);
      if (found) for (const n of found) quotedDigits.add(n);
    }
  }

  const out: string[] = [];
  const found = recap.paragraph.match(NUMERAL) || [];
  for (const n of found) {
    if (proven.has(n) || quotedDigits.has(n)) continue;
    out.push(n);
  }
  return out;
}

/**
 * What the engine calls: the recap, or null, and never a recap with an unproven number in it.
 *
 * The refusal is here rather than only in the test suite because a test proves what was true at
 * commit time and this has to be true at render time, on five demos already published, for
 * whatever the next edit to a sentence above turns out to say. Losing the cover is a small cost.
 * Printing a figure nobody can trace is the thing the entire ladder exists to prevent.
 */
export function safeDemoRecap(
  spec: DemoSpec,
  /*
   * A seam, and it is here for one reason worth stating: no honest spec can currently reach the
   * refusal below. Every figure this module states is recorded, so the only way to produce an
   * unproven numeral is to edit a sentence above and forget its figure, which is precisely the
   * future this guard is for and precisely what a test cannot arrange by writing a spec.
   *
   * A mutation pass made the cost of leaving it untestable concrete: deleting the refusal entirely
   * left all 18 tests passing. A guard nobody has ever seen fire is a guard that might not. So the
   * builder is injectable, the test hands in one that returns a tampered recap, and the mutation
   * is caught. Production never passes a second argument.
   */
  recapFor: (spec: DemoSpec) => DemoRecap | null = demoRecap,
): DemoRecap | null {
  const recap = recapFor(spec);
  if (!recap) return null;
  return unprovenNumerals(recap).length ? null : recap;
}
