/**
 * Per-row ceilings: `max_from` and `warn_from`.
 *
 * ## The gap these close, in the words of the data that found it
 *
 * The live Pay Application demo declares a `processing_cycle` entity with two numeric columns:
 * `planned_working_days`, labelled "Cycle target", with no ceiling of its own, and
 * `elapsed_working_days`, a meter with `max: 7`. Its one sample row carries
 * `planned_working_days: 7` and `elapsed_working_days: 1`.
 *
 * The 7 on the meter is a COPY of that row's target, because the contract could not say
 * "measure this against the number on this row". A second cycle with a ten-day target would
 * have been drawn against seven and been wrong. The duplicate was not carelessness; it was the
 * only thing the producer could express.
 *
 * ## What is being held to a promise here
 *
 * 1. A row is judged against ITS OWN ceiling.
 * 2. A row whose ceiling cannot be read is SKIPPED, never counted as under the line. "Nobody
 *    is late" and "we cannot tell whether anybody is late" are different facts.
 * 3. A broken reference costs at most one picture. Never a throw, never a guessed ceiling.
 * 4. Nothing is silently dead. A `warn` that `max_from` renders meaningless is REPORTED, so
 *    the author is told rather than left waiting for an amber band that never arrives.
 */
import {
  entitiesOf,
  hasCeiling,
  measuredFields,
  plainNumberFields,
  rowsPastLimit,
} from '../demoVisual/specReaders';
import { visualFieldProblems, type DemoSpec } from '../demoSpec/contract';
import { sampleTensionFindings } from '../demoSpec/sampleTension';
import { ev } from './visualFixtures';

/* ------------------------------------------------------------------ helpers */

function spec(entities: Record<string, unknown>, screens: Record<string, unknown>): DemoSpec {
  return {
    schema_version: 2,
    environment: 'demo',
    app: { name: 'Ceiling', descriptor: 'ceiling', persona: { name: 'Pat Quill', role: 'Manager' } },
    events: [ev({ event_id: 'e1', work_id: 'w1', occurred_at: '2026-11-25T12:00:00Z' })],
    entities,
    screens,
    nav: [{ group: 'Demo', items: Object.keys(screens).map((s) => ({ screen: s, label: s, icon: 'list' })) }],
  } as unknown as DemoSpec;
}

/** One entity, two numeric columns: the measured value and the per-row ceiling it is judged against. */
function cycleSpec(
  fields: Array<Record<string, unknown>>,
  rows: Array<Record<string, unknown>>,
): DemoSpec {
  return spec(
    { cycle: { label: 'Cycle', plural: 'Cycles', fields, rows } },
    { list: { type: 'list', entity: 'cycle' } },
  );
}

function elapsedOn(fields: Array<Record<string, unknown>>, rows: Array<Record<string, unknown>>) {
  const s = cycleSpec(fields, rows);
  const entity = entitiesOf(s).find((x) => x.key === 'cycle')!;
  return { entity, field: entity.fields.find((f) => f.key === 'elapsed')! };
}

/** The shape the real Pay Application spec would carry once it states its ceiling honestly. */
const PAY_APPLICATION_FIELDS = [
  { key: 'name', type: 'text' },
  { key: 'planned', type: 'number', unit: 'working days' },
  { key: 'elapsed', type: 'meter', unit: 'working days', max_from: 'planned' },
];

/* ------------------------------------------------------- rowsPastLimit, per row */

describe('rowsPastLimit against a ceiling that differs per row', () => {
  it('judges each row against its own ceiling, not against one number for the column', () => {
    // 9 of 7 is over. 9 of 30 is not. One absolute ceiling could not get both right.
    const { entity, field } = elapsedOn(PAY_APPLICATION_FIELDS, [
      { id: 'a', planned: 7, elapsed: 9 },
      { id: 'b', planned: 30, elapsed: 9 },
    ]);
    expect(rowsPastLimit(entity, field)).toEqual({ over: 1, warned: 0 });
  });

  it('counts nothing when every row is inside its own ceiling', () => {
    const { entity, field } = elapsedOn(PAY_APPLICATION_FIELDS, [
      { id: 'a', planned: 7, elapsed: 1 },
      { id: 'b', planned: 30, elapsed: 29 },
    ]);
    expect(rowsPastLimit(entity, field)).toEqual({ over: 0, warned: 0 });
  });

  it('is strictly greater, so a row exactly on its own line is not over it', () => {
    const { entity, field } = elapsedOn(PAY_APPLICATION_FIELDS, [{ id: 'a', planned: 7, elapsed: 7 }]);
    expect(rowsPastLimit(entity, field)).toEqual({ over: 0, warned: 0 });
  });

  it('SKIPS a row whose own ceiling is missing, rather than calling it under the line', () => {
    /*
     * The row carries 9 and states no target. Counting it as under would turn "we cannot tell"
     * into "this one is fine", which is the one reading of missing data this engine refuses.
     * Row b is the control: the counts still work for rows that can be judged.
     */
    const { entity, field } = elapsedOn(PAY_APPLICATION_FIELDS, [
      { id: 'a', elapsed: 9 },
      { id: 'b', planned: 7, elapsed: 9 },
    ]);
    expect(rowsPastLimit(entity, field)).toEqual({ over: 1, warned: 0 });
  });

  it('SKIPS a row whose own ceiling is not a number', () => {
    const { entity, field } = elapsedOn(PAY_APPLICATION_FIELDS, [
      { id: 'a', planned: 'as agreed', elapsed: 9 },
    ]);
    expect(rowsPastLimit(entity, field)).toEqual({ over: 0, warned: 0 });
  });

  it('still skips a row carrying no value of its own, exactly as before', () => {
    const { entity, field } = elapsedOn(PAY_APPLICATION_FIELDS, [
      { id: 'a', planned: 7 },
      { id: 'b', planned: 7, elapsed: 9 },
    ]);
    expect(rowsPastLimit(entity, field)).toEqual({ over: 1, warned: 0 });
  });
});

/* ------------------------------------------------- broken references cost one picture */

describe('a max_from that cannot be resolved means NO ceiling, never a guess and never a throw', () => {
  it('names a field the entity does not declare', () => {
    const { entity, field } = elapsedOn(
      [{ key: 'elapsed', type: 'meter', max_from: 'renamed_away' }],
      [{ id: 'a', elapsed: 9, renamed_away: 2 }],
    );
    expect(rowsPastLimit(entity, field)).toEqual({ over: 0, warned: 0 });
    expect(hasCeiling(entity, field)).toBe(false);
  });

  it('names a field that holds words rather than numbers', () => {
    const { entity, field } = elapsedOn(
      [{ key: 'agreed', type: 'text' }, { key: 'elapsed', type: 'meter', max_from: 'agreed' }],
      [{ id: 'a', agreed: '7', elapsed: 9 }],
    );
    // The row even holds a parseable "7". Declared type wins: a column of text is not a limit.
    expect(rowsPastLimit(entity, field)).toEqual({ over: 0, warned: 0 });
  });

  it('does not take an absolute max away from a field that states both', () => {
    const { entity, field } = elapsedOn(
      [{ key: 'elapsed', type: 'meter', max: 7, max_from: 'renamed_away' }],
      [{ id: 'a', elapsed: 9 }],
    );
    expect(rowsPastLimit(entity, field)).toEqual({ over: 1, warned: 0 });
  });
});

/* ------------------------------------------------------------------- the amber line */

describe('amber under a per-row ceiling comes from warn_from, and from nothing else', () => {
  const withWarn = [
    { key: 'planned', type: 'number' },
    { key: 'soon', type: 'number' },
    { key: 'elapsed', type: 'meter', max_from: 'planned', warn_from: 'soon' },
  ];

  it('counts a row at or past its own warning level but not yet over its own ceiling', () => {
    const { entity, field } = elapsedOn(withWarn, [{ id: 'a', planned: 7, soon: 5, elapsed: 6 }]);
    expect(rowsPastLimit(entity, field)).toEqual({ over: 0, warned: 1 });
  });

  it('never counts one row as both over and warned', () => {
    const { entity, field } = elapsedOn(withWarn, [{ id: 'a', planned: 7, soon: 5, elapsed: 9 }]);
    expect(rowsPastLimit(entity, field)).toEqual({ over: 1, warned: 0 });
  });

  it('IGNORES an absolute warn once the ceiling is per row', () => {
    /*
     * This is the whole argument for assumption A1, as data. One amber line fixed at 8 is
     * meaningless across rows whose ceilings are 7 and 700: row b sits at 9 of 700, which is
     * 1% of the way to its limit, and an absolute warn would paint it amber.
     */
    const { entity, field } = elapsedOn(
      [{ key: 'planned', type: 'number' }, { key: 'elapsed', type: 'meter', max_from: 'planned', warn: 8 }],
      [{ id: 'a', planned: 7, elapsed: 6 }, { id: 'b', planned: 700, elapsed: 9 }],
    );
    expect(rowsPastLimit(entity, field)).toEqual({ over: 0, warned: 0 });
  });

  it('leaves an absolute warn working exactly as before when the ceiling is absolute', () => {
    const { entity, field } = elapsedOn(
      [{ key: 'elapsed', type: 'number', max: 7, warn: 5 }],
      [{ id: 'a', elapsed: 6 }],
    );
    expect(rowsPastLimit(entity, field)).toEqual({ over: 0, warned: 1 });
  });
});

/* --------------------------------------------- which list the field belongs to */

describe('a per-row ceiling moves the field out of "compared against each other"', () => {
  it('measuredFields includes it, so a tile and a reference line can be planned', () => {
    const s = cycleSpec(PAY_APPLICATION_FIELDS, [{ id: 'a', planned: 7, elapsed: 9 }]);
    const entity = entitiesOf(s).find((x) => x.key === 'cycle')!;
    expect(measuredFields(entity).map((f) => f.key)).toContain('elapsed');
  });

  it('plainNumberFields excludes it, because it is no longer a bare number', () => {
    const s = cycleSpec(
      [{ key: 'planned', type: 'number' }, { key: 'elapsed', type: 'number', max_from: 'planned' }],
      [{ id: 'a', planned: 7, elapsed: 9 }],
    );
    const entity = entitiesOf(s).find((x) => x.key === 'cycle')!;
    expect(plainNumberFields(entity).map((f) => f.key)).not.toContain('elapsed');
    // The ceiling column itself has no ceiling of its own, so it stays a plain number.
    expect(plainNumberFields(entity).map((f) => f.key)).toContain('planned');
  });

  it('a dangling max_from leaves the field a plain number, matching what the engine can draw', () => {
    const s = cycleSpec(
      [{ key: 'elapsed', type: 'number', max_from: 'renamed_away' }],
      [{ id: 'a', elapsed: 9 }],
    );
    const entity = entitiesOf(s).find((x) => x.key === 'cycle')!;
    expect(plainNumberFields(entity).map((f) => f.key)).toContain('elapsed');
    expect(measuredFields(entity).map((f) => f.key)).not.toContain('elapsed');
  });
});

/* ----------------------------------------------- the door tells the author, every time */

describe('visualFieldProblems reports every way a per-row ceiling can be dead', () => {
  const problemsFor = (fields: Array<Record<string, unknown>>): string[] =>
    visualFieldProblems(cycleSpec(fields, [{ id: 'a' }])).map((p) => p.message);

  it('says nothing about a well-formed per-row ceiling', () => {
    expect(problemsFor(PAY_APPLICATION_FIELDS)).toEqual([]);
  });

  it('a meter is satisfied by max_from, with no absolute max of its own', () => {
    expect(problemsFor([
      { key: 'planned', type: 'number' },
      { key: 'elapsed', type: 'meter', max_from: 'planned' },
    ])).toEqual([]);
  });

  it('reports a max_from naming a field the entity does not declare', () => {
    expect(problemsFor([{ key: 'elapsed', type: 'meter', max_from: 'renamed_away' }]).join(' '))
      .toContain('which this entity does not declare');
  });

  it('reports a max_from naming a field that is not a number', () => {
    expect(problemsFor([
      { key: 'agreed', type: 'text' },
      { key: 'elapsed', type: 'meter', max_from: 'agreed' },
    ]).join(' ')).toContain('is not a number, money or meter field');
  });

  it('reports a max_from naming the field itself', () => {
    expect(problemsFor([{ key: 'elapsed', type: 'meter', max_from: 'elapsed' }]).join(' '))
      .toContain('names this field itself');
  });

  it('reports a max_from that is not a string at all', () => {
    expect(problemsFor([{ key: 'elapsed', type: 'meter', max_from: 7 }]).join(' '))
      .toContain('must name a numeric field on this entity');
  });

  it('REPORTS the dead absolute warn, so an author is never left waiting for amber', () => {
    /*
     * The reason this is a finding rather than a silent skip: `visualFieldProblems` "returns
     * findings and refuses nothing", and it already reports the analogous dead declaration for
     * `window.from`. An ignored field the author is not told about is a picture that never
     * appears for no stated reason, which is the exact failure this whole module exists to end.
     */
    const msgs = problemsFor([
      { key: 'planned', type: 'number' },
      { key: 'elapsed', type: 'meter', max_from: 'planned', warn: 8 },
    ]).join(' ');
    expect(msgs).toContain('warn is ignored when max_from sets a ceiling per row');
    expect(msgs).toContain('use warn_from');
  });

  it('reports a warn_from with no max_from to warn against', () => {
    expect(problemsFor([
      { key: 'soon', type: 'number' },
      { key: 'elapsed', type: 'meter', max: 7, warn_from: 'soon' },
    ]).join(' ')).toContain('warn_from has no max_from to warn against');
  });

  it('still reports a lone warn with no ceiling of any kind, as it always did', () => {
    expect(problemsFor([{ key: 'elapsed', type: 'number', warn: 5 }]).join(' '))
      .toContain('warn has no max or target to warn against');
  });

  it('no longer reports a lone warn as dead when max_from supplies the ceiling', () => {
    const msgs = problemsFor([
      { key: 'planned', type: 'number' },
      { key: 'elapsed', type: 'meter', max_from: 'planned', warn: 8 },
    ]).join(' ');
    expect(msgs).not.toContain('warn has no max or target to warn against');
  });
});

/* ------------------------------------------- the tension finding keeps its wording honest */

describe('sampleTensionFindings under a per-row ceiling', () => {
  it('names the ceiling COLUMN instead of printing a ceiling of null', () => {
    /*
     * `max_from` leaves `field.max` null, so the original wording rendered as "states a ceiling
     * of null" and asked the producer to put a row over nothing.
     */
    const msgs = sampleTensionFindings(cycleSpec(PAY_APPLICATION_FIELDS, [
      { id: 'a', name: 'Current billing cycle', planned: 7, elapsed: 1 },
    ])).map((p) => p.message);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain('a ceiling per row, read from planned');
    expect(msgs[0]).toContain("over that row's own planned");
    expect(msgs[0]).not.toContain('null');
  });

  it('stays quiet once a row exceeds its own target, because the band now has its figure', () => {
    expect(sampleTensionFindings(cycleSpec(PAY_APPLICATION_FIELDS, [
      { id: 'a', name: 'Tight cycle', planned: 7, elapsed: 9 },
      { id: 'b', name: 'Roomy cycle', planned: 30, elapsed: 4 },
    ]))).toEqual([]);
  });

  it('keeps the absolute wording when the ceiling is absolute', () => {
    const msgs = sampleTensionFindings(cycleSpec(
      [{ key: 'elapsed', type: 'number', max: 7 }],
      [{ id: 'a', elapsed: 1 }],
    )).map((p) => p.message);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain('a ceiling of 7');
  });
});
