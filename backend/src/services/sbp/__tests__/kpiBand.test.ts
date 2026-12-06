/**
 * The band of figures: how many, how much, how many are late.
 *
 * ## What this kind is for, and why it is tested apart from the others
 *
 * Every other visual in this engine redraws rows that are already on the screen. A band is the
 * one that puts a number on the page which appears in no row, so it is the only kind that can
 * be WRONG rather than merely unhelpful: a total that does not add up, a count that counts the
 * wrong state, a red tile over a figure that is fine. The tests below are therefore mostly
 * arithmetic against hand-counted fixtures, not shape assertions.
 *
 * ## The promise each test is holding the band to
 *
 * 1. Nothing is invented. Every field a tile names is a field the entity declares.
 * 2. Every figure is recountable. Every tile carries the instruction for arriving at it.
 * 3. Tone is read off the figure, never off a category.
 * 4. A figure that cannot be derived is ABSENT, never estimated.
 */
import { visualPlan, type KpiTile, type VisualBlock } from '../demoVisual/visualPlan';
import { MAX_KPI_TILES, MIN_KPI_ROWS, MIN_KPI_SUM_ROWS } from '../demoVisual/visualRules';
import { entitiesOf, rowsPastLimit } from '../demoVisual/specReaders';
import type { DemoSpec } from '../demoSpec/contract';
import { ALL_FIXTURES, ev } from './visualFixtures';

/* ------------------------------------------------------------------ helpers */

function spec(entities: Record<string, unknown>, screens: Record<string, unknown>, events = [
  ev({ event_id: 'e1', work_id: 'w1', occurred_at: '2026-11-25T12:00:00Z' }),
]): DemoSpec {
  return {
    schema_version: 2,
    environment: 'demo',
    app: { name: 'Band', descriptor: 'band', persona: { name: 'Pat Quill', role: 'Manager' } },
    events,
    entities,
    screens,
    nav: [{ group: 'Demo', items: Object.keys(screens).map((s) => ({ screen: s, label: s, icon: 'list' })) }],
  } as unknown as DemoSpec;
}

function bandOn(s: DemoSpec, screen: string): VisualBlock | null {
  const sp = visualPlan(s).screens.find((x) => x.screen === screen);
  return (sp && sp.blocks.find((b) => b.kind === 'kpi_band')) || null;
}

function skipOn(s: DemoSpec, screen: string): { reason: string; detail: string } | null {
  const sp = visualPlan(s).screens.find((x) => x.screen === screen);
  const sk = sp && sp.skipped.find((b) => b.kind === 'kpi_band');
  return sk ? { reason: sk.reason, detail: sk.detail } : null;
}

function tile(b: VisualBlock | null, measure: string): KpiTile | null {
  return (b && b.tiles && b.tiles.find((t) => t.measure === measure)) || null;
}

/** A packet entity with a status, an amount, a ceiling and a time. Rows are hand-counted below. */
function packets(rows: Array<Record<string, unknown>>, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    packet: {
      label: 'Packet',
      plural: 'Packets',
      status: 'state',
      fields: [
        { key: 'state', type: 'enum', labels: { open: 'Open', done: 'Done' }, tones: { open: 'attention', done: 'ok' } },
        { key: 'amount', type: 'money', currency: 'USD' },
        { key: 'days', type: 'number', max: 7, unit: 'days' },
        { key: 'filed_at', type: 'datetime' },
      ],
      rows,
      ...over,
    },
  };
}

const SIX = [
  { id: 'p1', state: 'open', amount: 100, days: 9, filed_at: '2026-11-25T08:00:00Z' },
  { id: 'p2', state: 'open', amount: 250, days: 8, filed_at: '2026-11-25T09:00:00Z' },
  { id: 'p3', state: 'open', amount: 50, days: 2, filed_at: '2026-11-25T10:00:00Z' },
  { id: 'p4', state: 'done', amount: 400, days: 1, filed_at: '2026-11-25T10:30:00Z' },
  { id: 'p5', state: 'done', amount: 200, days: 3, filed_at: '2026-11-25T11:00:00Z' },
  { id: 'p6', state: 'done', amount: 1000, days: 4, filed_at: '2026-11-25T11:30:00Z' },
];

/* ------------------------------------------------------------------ the floor */

describe('a band is refused rather than padded', () => {
  it('one row is not a summary of itself', () => {
    const s = spec(packets([SIX[0]]), { list: { type: 'list', entity: 'packet' } });
    expect(bandOn(s, 'list')).toBeNull();
    expect(skipOn(s, 'list')).toEqual({
      reason: 'below_minimum',
      detail: `1 rows; needs ${MIN_KPI_ROWS} before a summary says more than the rows`,
    });
  });

  it('rows alone earn nothing: no attention state, no ceiling, no amount and no time is a skip', () => {
    const s = spec({
      note: {
        label: 'Note', plural: 'Notes',
        fields: [{ key: 'body', type: 'text' }],
        rows: [{ id: 'n1', body: 'one' }, { id: 'n2', body: 'two' }, { id: 'n3', body: 'three' }],
      },
    }, { list: { type: 'list', entity: 'note' } });
    expect(bandOn(s, 'list')).toBeNull();
    expect(skipOn(s, 'list')!.reason).toBe('no_candidate_data');
  });

  it('the refusal is the ONLY thing that keeps a one-figure band off the page', () => {
    // Guards the test above against passing for the wrong reason: give the same entity a time
    // field with values and the band appears, so the skip really was about derivable figures.
    const s = spec({
      note: {
        label: 'Note', plural: 'Notes',
        fields: [{ key: 'body', type: 'text' }, { key: 'at', type: 'datetime' }],
        rows: [
          { id: 'n1', body: 'one', at: '2026-11-25T08:00:00Z' },
          { id: 'n2', body: 'two', at: '2026-11-25T09:00:00Z' },
        ],
      },
    }, { list: { type: 'list', entity: 'note' } });
    expect(bandOn(s, 'list')).not.toBeNull();
  });
});

/* ------------------------------------------------------------------ the arithmetic */

describe('every figure is counted from the rows on the same screen', () => {
  const s = spec(packets(SIX), { list: { type: 'list', entity: 'packet' } });
  const band = bandOn(s, 'list');

  it('the count is the row count, and it comes first', () => {
    expect(band!.tiles![0]).toEqual({
      measure: 'count', field: null, state: null, figure: 6, tone: null,
      from: 'count the rows of Packets',
    });
  });

  it('in_state counts the state the SPEC tones as attention, not a state named by a word', () => {
    // Three open, three done. `open` is the attention-toned one; nothing here reads "open".
    expect(tile(band, 'in_state')).toEqual({
      measure: 'in_state', field: 'state', state: 'open', figure: 3, tone: 'bad',
      from: 'count the rows whose state is "open"',
    });
  });

  it('past_limit counts rows STRICTLY over the stated ceiling', () => {
    // days: 9, 8, 2, 1, 3, 4 against max 7. Two are over.
    expect(tile(band, 'past_limit')).toMatchObject({
      measure: 'past_limit', field: 'days', figure: 2, tone: 'bad',
      from: 'count the rows whose days is over 7',
    });
  });

  it('a row sitting exactly ON the ceiling is not over it', () => {
    /*
     * The six-row fixture has nothing at 7, so it cannot tell `>` from `>=` and a mutation to
     * the comparison survived it. A ceiling is the last acceptable value, not the first
     * unacceptable one, and a band that calls a packet at its limit late is crying wolf on the
     * one row whose owner did nothing wrong.
     */
    const onTheLine = SIX.map((r, i) => ({ ...r, days: i === 0 ? 7 : 1 }));
    const s2 = spec(packets(onTheLine), { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s2, 'list'), 'past_limit')).toBeNull();
  });

  it('sum adds the amount column and says how many rows it came from', () => {
    // 100 + 250 + 50 + 400 + 200 + 1000
    expect(tile(band, 'sum')).toEqual({
      measure: 'sum', field: 'amount', state: null, figure: 2000, tone: null,
      from: 'add the amount column across 6 of 6 rows',
    });
  });
});

describe('a figure that cannot be derived is absent, never estimated', () => {
  it('no stated ceiling means no past_limit tile at all', () => {
    const rows = SIX.map((r) => ({ ...r }));
    const s = spec({
      packet: {
        label: 'Packet', plural: 'Packets', status: 'state',
        fields: [
          { key: 'state', type: 'enum', tones: { open: 'attention' } },
          { key: 'days', type: 'number', unit: 'days' },
        ],
        rows,
      },
    }, { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s, 'list'), 'past_limit')).toBeNull();
  });

  it('a ceiling nothing exceeds produces no tile, rather than a green zero', () => {
    const under = SIX.map((r) => ({ ...r, days: 1 }));
    const s = spec(packets(under), { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s, 'list'), 'past_limit')).toBeNull();
  });

  it('an amount on too few rows is not totalled', () => {
    const sparse = SIX.map((r, i) => (i === 0 ? r : { ...r, amount: undefined }));
    const s = spec(packets(sparse), { list: { type: 'list', entity: 'packet' } });
    expect(MIN_KPI_SUM_ROWS).toBeGreaterThan(1);
    expect(tile(bandOn(s, 'list'), 'sum')).toBeNull();
  });

  it('a partly filled amount column says so in the recount line rather than implying a full total', () => {
    const half = SIX.map((r, i) => (i < 3 ? r : { ...r, amount: undefined }));
    const s = spec(packets(half), { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s, 'list'), 'sum')).toMatchObject({
      figure: 400, from: 'add the amount column across 3 of 6 rows',
    });
  });
});

/* ------------------------------------------------------------------ tone */

describe('tone is read off the figure, not off a category', () => {
  it('none in the attention state is ok, not merely uncolored', () => {
    const clear = SIX.map((r) => ({ ...r, state: 'done' }));
    const s = spec(packets(clear), { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s, 'list'), 'in_state')).toMatchObject({ figure: 0, tone: 'ok' });
  });

  it('the same state with rows in it is bad', () => {
    const s = spec(packets(SIX), { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s, 'list'), 'in_state')).toMatchObject({ figure: 3, tone: 'bad' });
  });

  it('a total carries no tone however large it is', () => {
    const huge = SIX.map((r) => ({ ...r, amount: 9_000_000 }));
    const s = spec(packets(huge), { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s, 'list'), 'sum')!.tone).toBeNull();
  });

  it('a waited duration carries no tone, because nothing states the line it is measured against', () => {
    /*
     * `expect(oldest && oldest.tone).toBeNull()` on the six-row fixture is what this was, and
     * it asserted nothing: the cap drops `oldest` there, so the short-circuit returned null and
     * a mutation toning every duration red survived. A tile has to BE here to be checked.
     */
    const s = spec({
      packet: {
        label: 'Packet', plural: 'Packets',
        fields: [{ key: 'filed_at', type: 'datetime' }],
        rows: SIX.map((r) => ({ id: r.id, filed_at: r.filed_at })),
      },
    }, { list: { type: 'list', entity: 'packet' } });
    const oldest = tile(bandOn(s, 'list'), 'oldest');
    expect(oldest).not.toBeNull();
    expect(oldest!.tone).toBeNull();
  });

  it('warned rows are amber and are NOT counted as over, so one row is never both', () => {
    const rows = [
      { id: 'p1', state: 'done', days: 6 },   // at warn, under max
      { id: 'p2', state: 'done', days: 6 },
      { id: 'p3', state: 'done', days: 1 },
    ];
    const s = spec({
      packet: {
        label: 'Packet', plural: 'Packets', status: 'state',
        fields: [
          { key: 'state', type: 'enum', tones: { done: 'ok' } },
          { key: 'days', type: 'number', max: 7, warn: 5, unit: 'days' },
        ],
        rows,
      },
    }, { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s, 'list'), 'past_limit')).toMatchObject({ figure: 0, tone: 'attention' });
  });
});

/* ----------------------------------------------- the rows the SCREEN shows, not the entity */

describe('a band counts the rows on its own screen', () => {
  /*
   * THE DEFECT THIS EXISTS FOR, found by looking at a rendered client demo rather than by any
   * test here.
   *
   * Middlesex Glass has a math review screen declaring `where: { check_type: 'arithmetic' }`.
   * Seventeen validation checks exist; five are arithmetic. The band read "17 Verification
   * Checks" above a table of five, and under it printed "count the rows of Verification
   * Checks", which is an instruction to count rows that are not on the page. Every figure on
   * that screen was wrong in the same direction, and the one tile designed to let a reader
   * check the band was the thing proving it could not be checked.
   */
  const MIXED = [
    { id: 'c1', kind: 'arithmetic', state: 'open', amount: 100 },
    { id: 'c2', kind: 'arithmetic', state: 'done', amount: 100 },
    { id: 'c3', kind: 'spelling', state: 'open', amount: 1000 },
    { id: 'c4', kind: 'spelling', state: 'open', amount: 1000 },
    { id: 'c5', kind: 'spelling', state: 'open', amount: 1000 },
  ];
  const entities = {
    check: {
      label: 'Check', plural: 'Checks', status: 'state',
      fields: [
        { key: 'kind', type: 'enum' },
        { key: 'state', type: 'enum', tones: { open: 'attention', done: 'ok' } },
        { key: 'amount', type: 'money', currency: 'USD' },
      ],
      rows: MIXED,
    },
  };
  const s = spec(entities, {
    narrow: { type: 'list', entity: 'check', where: { kind: 'arithmetic' } },
    wide: { type: 'list', entity: 'check' },
  });

  it('the count is the filtered count, not the entity count', () => {
    expect(tile(bandOn(s, 'narrow'), 'count')!.figure).toBe(2);
    expect(tile(bandOn(s, 'wide'), 'count')!.figure).toBe(5);
  });

  it('the attention count is filtered too, so the two screens honestly disagree', () => {
    expect(tile(bandOn(s, 'narrow'), 'in_state')!.figure).toBe(1);
    expect(tile(bandOn(s, 'wide'), 'in_state')!.figure).toBe(4);
  });

  it('the total adds only the amounts on the screen', () => {
    expect(tile(bandOn(s, 'narrow'), 'sum')).toMatchObject({
      figure: 200, from: 'add the amount column across 2 of 2 rows',
    });
    expect(tile(bandOn(s, 'wide'), 'sum')!.figure).toBe(3200);
  });

  it('only amounts the screen SHOWS are totalled', () => {
    /*
     * Found the same way as the filter defect: by looking. The pay applications screen lists
     * `current payment due` and the entity carries two other amounts. The band totalled the
     * contract sum and told the reader to "add the contract_total column", which is not a
     * column on that page. The recount line is the band's whole warrant, so a figure a reader
     * cannot follow where they are standing is the wrong figure however large it is.
     */
    const twoAmounts = {
      bill: {
        label: 'Bill', plural: 'Bills',
        fields: [
          { key: 'due_now', type: 'money', currency: 'USD', label: 'Due now' },
          { key: 'contract_total', type: 'money', currency: 'USD', label: 'Contract total' },
          { key: 'at', type: 'datetime' },
        ],
        rows: [
          { id: 'b1', due_now: 10, contract_total: 1000, at: '2026-11-25T08:00:00Z' },
          { id: 'b2', due_now: 20, contract_total: 2000, at: '2026-11-25T09:00:00Z' },
        ],
      },
    };
    const shown = spec(twoAmounts, {
      page: { type: 'list', entity: 'bill', columns: ['due_now', 'at'] },
    });
    const sums = (bandOn(shown, 'page')!.tiles || []).filter((t) => t.measure === 'sum');
    expect(sums.map((t) => ({ field: t.field, figure: t.figure }))).toEqual([
      { field: 'due_now', figure: 30 },
    ]);
  });

  it('a screen declaring no columns of its own totals every amount, because all of them show', () => {
    const twoAmounts = {
      bill: {
        label: 'Bill', plural: 'Bills',
        fields: [
          { key: 'due_now', type: 'money', currency: 'USD' },
          { key: 'contract_total', type: 'money', currency: 'USD' },
        ],
        rows: [
          { id: 'b1', due_now: 10, contract_total: 1000 },
          { id: 'b2', due_now: 20, contract_total: 2000 },
        ],
      },
    };
    const all = spec(twoAmounts, { page: { type: 'list', entity: 'bill' } });
    const sums = (bandOn(all, 'page')!.tiles || []).filter((t) => t.measure === 'sum');
    expect(sums.map((t) => t.field)).toEqual(['due_now', 'contract_total']);
  });

  it('a clause that leaves too few rows removes the band rather than shrinking it', () => {
    const one = spec(entities, { only: { type: 'list', entity: 'check', where: { id: 'c1' } } });
    expect(bandOn(one, 'only')).toBeNull();
    expect(skipOn(one, 'only')!.reason).toBe('below_minimum');
  });

  it('an array clause matches any of its values, the way the engine filters', () => {
    const many = spec(entities, {
      two: { type: 'list', entity: 'check', where: { id: ['c1', 'c3', 'c4'] } },
    });
    expect(tile(bandOn(many, 'two'), 'count')!.figure).toBe(3);
  });
});

/* ------------------------------------------------------------------ the helper itself */

describe('rowsPastLimit, held to its own promise rather than to what the band happens to show', () => {
  /*
   * The band prints `over` and ignores `warned`, so a mutation making one row count as BOTH
   * survived every test above. That is a gap in the tests, not dead code: this helper is
   * exported with a documented contract that the two counts never overlap, and the next reader
   * to use it for an amber band would inherit a figure that double-counts the worst rows.
   */
  function fieldOn(rows: Array<Record<string, unknown>>, over: Record<string, unknown>) {
    const s = spec({
      packet: {
        label: 'Packet', plural: 'Packets',
        fields: [{ key: 'days', type: 'number', ...over }],
        rows,
      },
    }, { list: { type: 'list', entity: 'packet' } });
    const e = entitiesOf(s).find((x) => x.key === 'packet')!;
    return { entity: e, field: e.fields.find((f) => f.key === 'days')! };
  }

  it('a row over the ceiling is counted as over and NOT also as warned', () => {
    // 9 is over 7 and is also at or past warn 5. It is one row, so it is one count.
    const { entity, field } = fieldOn([{ id: 'a', days: 9 }], { max: 7, warn: 5 });
    expect(rowsPastLimit(entity, field)).toEqual({ over: 1, warned: 0 });
  });

  it('the two counts together never exceed the rows that carry a number', () => {
    const { entity, field } = fieldOn(
      [{ id: 'a', days: 9 }, { id: 'b', days: 6 }, { id: 'c', days: 1 }, { id: 'd' }],
      { max: 7, warn: 5 },
    );
    const { over, warned } = rowsPastLimit(entity, field);
    expect({ over, warned }).toEqual({ over: 1, warned: 1 });
    expect(over + warned).toBeLessThanOrEqual(3);
  });

  it('no stated warn means no warned rows, rather than a guessed fraction of the ceiling', () => {
    const { entity, field } = fieldOn([{ id: 'a', days: 6 }, { id: 'b', days: 9 }], { max: 7 });
    expect(rowsPastLimit(entity, field)).toEqual({ over: 1, warned: 0 });
  });

  it('no stated ceiling means nothing is past anything', () => {
    const { entity, field } = fieldOn([{ id: 'a', days: 9 }], {});
    expect(rowsPastLimit(entity, field)).toEqual({ over: 0, warned: 0 });
  });
});

/* ------------------------------------------------------------------ the oldest */

describe('how long the oldest has waited', () => {
  it('is the earliest placeable time against the plan\'s now, not a clock read', () => {
    /*
     * A deliberately THIN entity: a time column and nothing else to measure. The six-row
     * fixture carries five measures against a cap of four, so `oldest` is correctly dropped
     * there, and asserting it on that fixture would be asserting the cap, not the clock.
     */
    const s = spec({
      packet: {
        label: 'Packet', plural: 'Packets',
        fields: [{ key: 'filed_at', type: 'datetime' }],
        rows: SIX.map((r) => ({ id: r.id, filed_at: r.filed_at })),
      },
    }, { list: { type: 'list', entity: 'packet' } });
    // Earliest filed_at 08:00Z; the latest event is 12:00Z. Four hours.
    expect(tile(bandOn(s, 'list'), 'oldest')).toMatchObject({
      measure: 'oldest', field: 'filed_at', figure: 4 * 60 * 60 * 1000,
      from: 'the earliest filed_at of 6 rows, measured against now',
    });
  });

  it('is absent when nothing on the entity can be placed in time', () => {
    const untimed = SIX.map(({ filed_at: _drop, ...r }) => r);
    const s = spec({
      packet: {
        label: 'Packet', plural: 'Packets', status: 'state',
        fields: [
          { key: 'state', type: 'enum', tones: { open: 'attention' } },
          { key: 'amount', type: 'money', currency: 'USD' },
        ],
        rows: untimed,
      },
    }, { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s, 'list'), 'oldest')).toBeNull();
  });

  it('is absent when the earliest row is not actually in the past', () => {
    /*
     * On the THIN entity, so the cap cannot be what removes the tile. Written first against
     * the six-row fixture, where `oldest` is the fifth of five measures and is dropped by the
     * cap regardless: the test passed, and a mutation deleting the comparison survived it.
     */
    const s = spec({
      packet: {
        label: 'Packet', plural: 'Packets',
        fields: [{ key: 'filed_at', type: 'datetime' }],
        // Every row filed after the last event. A negative wait is not a wait.
        rows: SIX.map((r) => ({ id: r.id, filed_at: '2026-11-25T18:00:00Z' })),
      },
    }, { list: { type: 'list', entity: 'packet' } });
    expect(tile(bandOn(s, 'list'), 'oldest')).toBeNull();
  });
});

/* ------------------------------------------------------------------ no duplicate facts */

describe('a screen that already counts per status does not get the same count twice', () => {
  /*
   * The events point at the packet rows on purpose. A home screen draws its pills from the
   * PRIMARY work entity, scored from events and inbound references, so a fixture whose events
   * name work ids no row carries gets a home screen with no pills at all, and would prove
   * nothing about duplication.
   */
  const s = spec(packets(SIX), {
    today: { type: 'home', title: 'Today', entity: 'packet' },
    list: { type: 'list', entity: 'packet' },
    watch: { type: 'monitor', entity: 'packet' },
  }, [
    ev({ event_id: 'e1', work_id: 'p1', occurred_at: '2026-11-25T11:00:00Z' }),
    ev({ event_id: 'e2', work_id: 'p2', occurred_at: '2026-11-25T12:00:00Z' }),
  ]);

  it.each(['today', 'watch'])('%s draws status pills, so its band omits in_state', (screen) => {
    const sp = visualPlan(s).screens.find((x) => x.screen === screen)!;
    expect(sp.blocks.some((b) => b.kind === 'status_pills')).toBe(true);
    expect(tile(bandOn(s, screen), 'in_state')).toBeNull();
  });

  it('a HOME screen whose pills were refused keeps in_state, so the figure is not lost twice', () => {
    /*
     * THE CASE THE RULE EXISTS FOR, and the one a screen-type check gets wrong.
     *
     * These events name work ids no row carries, so nothing scores as the primary work entity
     * and the home branch pushes no status pills at all. A band that dropped its attention
     * count because the screen is CALLED a home screen would take the figure off a page that
     * never showed it. Reading what was actually drawn is the whole point of planning the band
     * last.
     */
    const orphan = spec(packets(SIX), {
      today: { type: 'home', title: 'Today', entity: 'packet' },
    }, [ev({ event_id: 'e1', work_id: 'nothing-points-here', occurred_at: '2026-11-25T12:00:00Z' })]);
    const sp = visualPlan(orphan).screens.find((x) => x.screen === 'today')!;
    expect(sp.blocks.some((b) => b.kind === 'status_pills')).toBe(false);
    expect(tile(bandOn(orphan, 'today'), 'in_state')).toMatchObject({ figure: 3, tone: 'bad' });
  });

  it('a plain list draws no pills, so its band keeps in_state', () => {
    const sp = visualPlan(s).screens.find((x) => x.screen === 'list')!;
    expect(sp.blocks.some((b) => b.kind === 'status_pills')).toBe(false);
    expect(tile(bandOn(s, 'list'), 'in_state')).not.toBeNull();
  });
});

/* ------------------------------------------------------------------ the cap */

describe('the cap', () => {
  it('shows at most MAX_KPI_TILES and records what it left off', () => {
    const s = spec(packets(SIX), { list: { type: 'list', entity: 'packet' } });
    const band = bandOn(s, 'list')!;
    // count, in_state, past_limit, sum, oldest is five against a cap of four.
    expect(band.tiles!.length).toBe(MAX_KPI_TILES);
    expect(band.capped).toEqual({ shown: MAX_KPI_TILES, total: 5 });
  });

  it('keeps the bad news and drops the duration, because the cap cuts from the end', () => {
    const band = bandOn(spec(packets(SIX), { list: { type: 'list', entity: 'packet' } }), 'list')!;
    expect(band.tiles!.map((t) => t.measure)).toEqual(['count', 'in_state', 'past_limit', 'sum']);
  });
});

/* ------------------------------------------------------------------ the standing promises */

describe('across every fixture, the band keeps its two promises', () => {
  const bands: Array<{ name: string; screen: string; entity: string; band: VisualBlock }> = [];
  for (const { name, spec: s } of ALL_FIXTURES) {
    for (const sp of visualPlan(s).screens) {
      for (const b of sp.blocks) {
        if (b.kind === 'kpi_band') bands.push({ name, screen: sp.screen, entity: b.entity!, band: b });
      }
    }
  }

  it('the sweep found bands to check, so the two tests below cannot pass on an empty list', () => {
    expect(bands.length).toBeGreaterThan(3);
  });

  it('every field a tile names is a field its entity declares', () => {
    const bad: string[] = [];
    for (const { name, screen, entity, band } of bands) {
      const spec0 = ALL_FIXTURES.find((f) => f.name === name)!.spec;
      const keys = new Set(
        (entitiesOf(spec0).find((e) => e.key === entity)?.fields || []).map((f) => f.key),
      );
      for (const t of band.tiles || []) {
        if (t.field && !keys.has(t.field)) bad.push(`${name}/${screen}: ${t.measure} reads ${entity}.${t.field}`);
      }
      for (const k of band.fields) if (!keys.has(k)) bad.push(`${name}/${screen}: block names ${entity}.${k}`);
    }
    expect(bad).toEqual([]);
  });

  it('every tile says how to recount it', () => {
    const silent: string[] = [];
    for (const { name, screen, band } of bands) {
      for (const t of band.tiles || []) {
        if (!t.from || t.from.trim().length < 10) silent.push(`${name}/${screen}: ${t.measure}`);
      }
    }
    expect(silent).toEqual([]);
  });

  it('the same spec plans the same band twice', () => {
    for (const { spec: s } of ALL_FIXTURES) {
      expect(JSON.stringify(visualPlan(s))).toEqual(JSON.stringify(visualPlan(s)));
    }
  });
});
