/**
 * The visual rules: what the demo draws, decided from the shape of the data alone.
 *
 * Three properties carry this file, and two of them are negative.
 *
 *  1. DOMAIN INDEPENDENCE. The same function must find a timeline in shift coverage, in a sales
 *     pipeline and in a maintenance queue, for structural reasons, and must find none in a spec
 *     that has not earned one. A rule that reads a domain word passes one fixture and fails the
 *     rest, which is why there are six in unrelated shapes.
 *  2. REFUSALS ARE ASSERTED WITH THEIR CAUSE. "No funnel" is not a result; "no funnel because
 *     every stage holds the same number of rows" is. Asserting only absence would pass if the
 *     detection were deleted outright.
 *  3. NOTHING IS INVENTED. Every id a block names must exist in the spec it came from, and a
 *     `private` field may never appear in any block, on any screen, in any fixture.
 */
import fs from 'fs';
import path from 'path';
import { validateDemoSpecShape, type DemoSpec } from '../demoSpec/contract';
import { visualPlan, primaryWorkEntity, type VisualPlanResult } from '../demoVisual/visualPlan';
import { entitiesOf } from '../demoVisual/specReaders';
import {
  MAX_BAR_ROWS, MAX_FUNNEL_STAGES, MAX_TIMELINE_LANES, MIN_BAR_ROWS, MIN_TIMELINE_LANES,
} from '../demoVisual/visualRules';
import {
  ALL_FIXTURES, displayTimes, documentReview, maintenanceQueue, overCapSpec, salesPipeline,
  shiftCoverage, thinSpec,
} from './visualFixtures';

const kinds = (plan: VisualPlanResult, screen: string): string[] =>
  (plan.screens.find((s) => s.screen === screen)?.blocks || []).map((b) => b.kind);

const skipFor = (plan: VisualPlanResult, screen: string, kind: string) =>
  (plan.screens.find((s) => s.screen === screen)?.skipped || []).find((s) => s.kind === kind);

const allBlocks = (plan: VisualPlanResult) =>
  [...plan.global, ...plan.screens.flatMap((s) => s.blocks)];

describe('the fixtures are real specs, so nothing below is proved against a shape that cannot exist', () => {
  it.each(ALL_FIXTURES.map((f) => [f.name, f.spec] as const))('%s passes the demo-spec contract', (_name, spec) => {
    expect(validateDemoSpecShape(spec)).toEqual([]);
  });

  it('covers six structurally different specs, not six wordings of one', () => {
    const plans = ALL_FIXTURES.map((f) => visualPlan(f.spec));
    const shapes = plans.map((p) => JSON.stringify(p.screens.map((s) => s.blocks.map((b) => b.kind))));
    expect(new Set(shapes).size).toBe(ALL_FIXTURES.length);
  });
});

describe('determinism', () => {
  it.each(ALL_FIXTURES.map((f) => [f.name, f.spec] as const))('%s plans identically twice', (_name, spec) => {
    expect(visualPlan(spec)).toEqual(visualPlan(spec));
  });

  it('takes "now" from the latest event, never from the wall clock', () => {
    // The whole demo is reproducible only if this is true: a clock read would make the same spec
    // render differently tomorrow, and the timeline's now line is drawn from this value.
    expect(visualPlan(shiftCoverage).now).toBe('2026-11-25T13:30:00Z');
    expect(visualPlan(thinSpec).now).toBe('2026-11-25T14:00:00Z');
  });

  it('answers null for "now" when a spec records no events at all', () => {
    const empty = { ...thinSpec, events: [] };
    expect(visualPlan(empty).now).toBeNull();
  });
});

describe('the primary work entity is found structurally', () => {
  it('picks the entity the events and the other entities point at', () => {
    expect(primaryWorkEntity(entitiesOf(shiftCoverage), shiftCoverage.events)).toBe('gap');
    expect(primaryWorkEntity(entitiesOf(salesPipeline), salesPipeline.events)).toBe('deal');
    expect(primaryWorkEntity(entitiesOf(maintenanceQueue), maintenanceQueue.events)).toBe('work_order');
  });

  it('answers null rather than guessing when nothing points anywhere', () => {
    // thinSpec's one event names a work id no row carries, and no entity refs another.
    expect(primaryWorkEntity(entitiesOf(thinSpec), thinSpec.events)).toBeNull();
  });
});

describe('a work id written as <table>-<row id> still names its row', () => {
  /*
   * What the generated specs actually write, and what it cost.
   *
   * The contract says `work_id` is a row's own id. The agent that refines a spec wrote
   * `"gap-lark"` while the row was `"lark"`, and scored as a raw string that event counted for
   * NOTHING: the entity the work is about lost every point it should have earned, another
   * entity won on inbound references alone, and the timeline was planned from the wrong one.
   *
   * On the live demo the effect was quieter and worse: the right entity still won on refs, the
   * lanes came from its rows, and not one of the twenty-three event marks matched a lane. Three
   * bars, no marks, no error. A chart of empty bars reads as a finished picture.
   */
  const prefixed: DemoSpec = {
    ...shiftCoverage,
    events: shiftCoverage.events.map((e) => ({ ...e, work_id: `gap-${e.work_id}` })),
  };

  it('scores the entity the work belongs to, under either spelling', () => {
    expect(visualPlan(prefixed).primaryWorkEntity).toBe('gap');
    // The control: the same spec spelled plainly gives the same answer, so this is about the
    // spelling and not about the fixture.
    expect(visualPlan(shiftCoverage).primaryWorkEntity).toBe('gap');
  });

  it('plans the same timeline from the rows either way', () => {
    const of = (s: DemoSpec) => visualPlan(s).screens
      .find((x) => x.screen === 'today')?.blocks.find((b) => b.kind === 'timeline');
    expect(of(prefixed)).toEqual(of(shiftCoverage));
    expect(of(prefixed)!.fields).toEqual(['opens_at', 'closes_at']);
  });

  it('strips ONLY a prefix that is the entity\'s own key, so no row is invented', () => {
    // An id that merely contains a hyphen is left alone: `shift-2` is not `gap`'s row `2`.
    const unrelated: DemoSpec = {
      ...shiftCoverage,
      events: shiftCoverage.events.map((e) => ({ ...e, work_id: `shift-${e.work_id}` })),
    };
    const plan = visualPlan(unrelated);
    const timeline = plan.screens.find((x) => x.screen === 'today')?.blocks.find((b) => b.kind === 'timeline');
    // Nothing matched, so the rows route was never earned and the events stand in.
    expect(timeline?.fields).toEqual(['work_id', 'occurred_at']);
  });
});

describe('a declared waiting period rides on the timeline block', () => {
  /*
   * The reference console draws a second interval under each lane: the window a reply was
   * expected in, solid while it ran and dashed once it is past. It is a promise the system
   * made, and it is the one thing on that chart that can be BROKEN rather than merely late.
   *
   * It is declared, never inferred. A window guessed from the shape of the data would be a
   * deadline nobody agreed to.
   */
  const gap = (shiftCoverage.entities as Record<string, {
    fields: Array<Record<string, unknown>>; rows: Array<Record<string, unknown>>;
  }>).gap;
  const withWindow = (over: Record<string, unknown> = {}): DemoSpec => ({
    ...shiftCoverage,
    entities: {
      ...(shiftCoverage.entities as Record<string, unknown>),
      gap: {
        ...gap,
        window: { from: 'opens_at', to: 'replies_due', label: 'replies due', ...over },
        fields: [...gap.fields, { key: 'replies_due', label: 'Replies due', type: 'datetime' }],
        rows: gap.rows.map((r) => ({ ...r, replies_due: '2026-11-25T09:30:00Z' })),
      },
    },
  } as DemoSpec);

  const timelineOf = (s: DemoSpec) => visualPlan(s).screens
    .find((x) => x.screen === 'today')?.blocks.find((b) => b.kind === 'timeline');

  it('carries the window when the entity declares one that can be placed', () => {
    expect(timelineOf(withWindow())?.window).toEqual({
      from: 'opens_at', to: 'replies_due', label: 'replies due',
    });
  });

  it('carries nothing when no window is declared, so every existing spec is unchanged', () => {
    expect(timelineOf(shiftCoverage)?.window).toBeUndefined();
  });

  it('refuses a window whose ends name fields the entity does not have', () => {
    // Not a typo to be forgiven: a promise about data that is not there.
    expect(timelineOf(withWindow({ to: 'no_such_field' }))?.window).toBeUndefined();
  });

  it('refuses a window whose ends are not times', () => {
    expect(timelineOf(withWindow({ to: 'state' }))?.window).toBeUndefined();
  });

  it('refuses a window that no row can actually place', () => {
    /*
     * Declared, well typed, and empty on every row. Carrying it would have the engine reserve
     * room under every bar for a line it then cannot draw.
     */
    const blank = withWindow();
    const e = (blank.entities as Record<string, { rows: Array<Record<string, unknown>> }>).gap;
    e.rows = e.rows.map((r) => ({ ...r, replies_due: null }));
    expect(timelineOf(blank)?.window).toBeUndefined();
  });
});

describe('timeline: two routes to the same picture', () => {
  it('draws lanes from the WORK ITEMS when they carry two times of their own', () => {
    const plan = visualPlan(shiftCoverage);
    const block = plan.screens.find((s) => s.screen === 'today')?.blocks.find((b) => b.kind === 'timeline');
    expect(block).toBeDefined();
    expect(block!.entity).toBe('gap');
    expect(block!.fields).toEqual(['opens_at', 'closes_at']);
    expect(block!.items).toEqual(['g1', 'g2', 'g3']);
  });

  it('falls back to lanes from the EVENTS when rows carry only one time', () => {
    // The sales fixture exists for this: `deal` has `opened_on` and nothing else, so route 1
    // cannot fire and route 2 must. A rule that only knew route 1 would silently lose the
    // timeline for every project whose work items have a single date.
    const block = visualPlan(salesPipeline).screens
      .find((s) => s.screen === 'board')?.blocks.find((b) => b.kind === 'timeline');
    expect(block).toBeDefined();
    expect(block!.fields).toEqual(['work_id', 'occurred_at']);
    expect(block!.items).toEqual(['deal1', 'deal2', 'deal3']);
  });

  it('draws the rows from DISPLAY strings, anchored to the spec\'s own day', () => {
    /*
     * This fixture is the shape of the first real generated spec: `"Nov 25, 2026"`,
     * `"8:30 AM CST"`, `"2:30 PM CST"`. It used to fall through to the events, because
     * `date`/`time`/`datetime` hold display strings by contract and nothing could place them.
     *
     * Phase 3 made them placeable: the spec carries ONE moment, so a bare clock is read against
     * the day of the spec's own latest event. The work items are now the lanes, which is the
     * picture the rows were always describing, and the events become the marks ON them.
     */
    const plan = visualPlan(displayTimes);
    const block = plan.screens.find((s) => s.screen === 'today')?.blocks.find((b) => b.kind === 'timeline');
    expect(block).toBeDefined();
    expect(block!.entity).toBe('job');
    // The SAME-TYPE pair: the shift's own start and end, not `shift_date` to `starts_at`, which
    // is a bar from midnight to half past eight and a true picture of nothing.
    expect(block!.fields).toEqual(['starts_at', 'ends_at']);
    expect(block!.items).toEqual(['job1', 'job2', 'job3']);
  });

  it('refuses the rows when nothing in the spec says what DAY a bare clock belongs to', () => {
    /*
     * The other direction, and the reason the anchor is taken from the spec rather than assumed:
     * with no event time and no `generated_at` there is no day, and placing "8:30 AM" would mean
     * inventing one. A timeline drawn on an invented day is worse than the table it replaced.
     */
    const unplaceable = displayTimes.events.map((e) => ({ ...e, occurred_at: 'Nov 25, 9:10 AM' }));
    const plan = visualPlan({ ...displayTimes, events: unplaceable, source: undefined });
    expect(plan.anchor).toBeNull();
    // Still the right entity, so this is a refusal about TIME and not about finding the work.
    expect(plan.primaryWorkEntity).toBe('job');
    const screen = plan.screens.find((s) => s.screen === 'today');
    expect(screen?.blocks.some((b) => b.kind === 'timeline')).toBe(false);
    const skipped = screen?.skipped.find((b) => b.kind === 'timeline');
    expect(skipped?.reason).toBe('below_minimum');
    // Both routes refused for the same cause, and the detail says so rather than implying the
    // spec was short of events: there are four, and none of them can be placed.
    expect(skipped?.detail).toContain('0 placeable events of 4');
  });

  it('takes the anchor from generated_at when no event time can supply one', () => {
    const fromSource: DemoSpec = {
      ...displayTimes,
      events: displayTimes.events.map((e) => ({ ...e, occurred_at: 'Nov 25, 9:10 AM' })),
      source: { generated_at: '2026-11-25T12:00:00Z' },
    };
    const plan = visualPlan(fromSource);
    expect(plan.anchor).toEqual({ year: 2026, month: 10, day: 25 });
    const block = plan.screens.find((s) => s.screen === 'today')?.blocks.find((b) => b.kind === 'timeline');
    expect(block!.fields).toEqual(['starts_at', 'ends_at']);
  });

  it('still uses the rows when their times really are instants, so the fix did not disable route 1', () => {
    // Both directions. A fix that simply stopped using the rows would pass the test above.
    const block = visualPlan(shiftCoverage).screens
      .find((s) => s.screen === 'today')?.blocks.find((b) => b.kind === 'timeline');
    expect(block!.fields).toEqual(['opens_at', 'closes_at']);
  });

  it('refuses a timeline the data has not earned, and says why', () => {
    const skip = skipFor(visualPlan(thinSpec), 'home', 'timeline');
    expect(skip).toBeDefined();
    expect(skip!.reason).toBe('below_minimum');
    expect(skip!.fallback).toBe('table');
    expect(skip!.detail).toContain(`needs ${MIN_TIMELINE_LANES} lanes`);
  });
});

describe('funnel: narrowing is the whole point', () => {
  it('draws stages in narrowing order for child rows of the work item', () => {
    const block = visualPlan(shiftCoverage).screens
      .find((s) => s.screen === 'today')?.blocks.find((b) => b.kind === 'funnel');
    expect(block).toBeDefined();
    expect(block!.entity).toBe('offer');
    expect(block!.items).toEqual(['sent', 'replied', 'accepted']);
  });

  it('refuses a funnel whose stages all hold the same count, because nothing narrows', () => {
    /*
     * Built here rather than taken from a fixture, because this needs the ONE shape no fixture
     * has: a real child of the work entity whose stages are all the same size. An earlier version
     * of this test asserted against `documentReview` and accepted either skip reason, which made
     * it pass for the wrong cause (that spec has no child entity at all, so it never reaches the
     * narrowing check). Equal counts drawn as a funnel imply a drop-off that is not in the data.
     */
    const flat = {
      ...documentReview,
      entities: {
        ...(documentReview as { entities?: Record<string, unknown> }).entities,
        step: {
          label: 'Step', plural: 'Steps', status: 'state',
          fields: [
            { key: 'doc', type: 'ref', ref: 'doc' },
            { key: 'state', type: 'enum', labels: { a: 'A', b: 'B' } },
          ],
          rows: [
            { id: 'st1', doc: 'doc1', state: 'a' }, { id: 'st2', doc: 'doc2', state: 'a' },
            { id: 'st3', doc: 'doc1', state: 'b' }, { id: 'st4', doc: 'doc2', state: 'b' },
          ],
        },
      },
    } as typeof documentReview;
    expect(validateDemoSpecShape(flat)).toEqual([]);

    const skip = (visualPlan(flat).screens.find((s) => s.screen === 'desk')?.skipped || [])
      .find((s) => s.kind === 'funnel' && s.entity === 'step');
    expect(skip).toBeDefined();
    expect(skip!.reason).toBe('no_variation');
    expect(skip!.detail).toContain('nothing narrows');
  });

  it('refuses a funnel on an entity that is not a child of the work item', () => {
    const skip = skipFor(visualPlan(documentReview), 'desk', 'funnel');
    expect(skip).toBeDefined();
    expect(skip!.reason).toBe('no_candidate_data');
  });

  it('refuses a funnel when the spec has no child entity at all', () => {
    const skip = skipFor(visualPlan(maintenanceQueue), 'desk', 'funnel');
    expect(skip).toBeDefined();
    expect(skip!.reason).toBe('no_candidate_data');
  });
});

describe('bars', () => {
  it('draws a comparison when enough rows share one number', () => {
    const block = visualPlan(shiftCoverage).screens
      .find((s) => s.screen === 'people')?.blocks.find((b) => b.kind === 'comparison_bars');
    expect(block).toBeDefined();
    expect(block!.fields).toEqual(['hours']);
    expect(block!.items).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  it('refuses a comparison below the minimum and names the count it had', () => {
    const skip = skipFor(visualPlan(thinSpec), 'items', 'comparison_bars');
    expect(skip).toBeDefined();
    expect(skip!.reason).toBe('below_minimum');
    expect(skip!.detail).toContain(`needs ${MIN_BAR_ROWS}`);
  });

  it('draws a meter against its stated target rather than alone', () => {
    const block = visualPlan(maintenanceQueue).screens
      .find((s) => s.screen === 'orders')?.blocks.find((b) => b.kind === 'target_bar');
    expect(block).toBeDefined();
    expect(block!.fields).toEqual(['response_minutes']);
  });

  it('refuses a target bar where no number states what it is measured against', () => {
    const skip = skipFor(visualPlan(salesPipeline), 'deals', 'target_bar');
    expect(skip).toBeDefined();
    expect(skip!.reason).toBe('no_candidate_data');
  });
});

describe('events become pictures of their own', () => {
  it('draws a path of steps from causally linked events', () => {
    const block = visualPlan(shiftCoverage).screens
      .find((s) => s.screen === 'gaps')?.blocks.find((b) => b.kind === 'step_path');
    expect(block).toBeDefined();
    expect(block!.items).toEqual(['g1', 'g2']);
  });

  it('refuses a path when no event names a parent', () => {
    const skip = skipFor(visualPlan(documentReview), 'docs', 'step_path');
    expect(skip).toBeDefined();
    expect(skip!.reason).toBe('below_minimum');
  });

  it('builds the roster from the EVENTS, not from a roster the plan may have left empty', () => {
    // Guard 4, and the defect it comes from: the old engine printed "the plan names no agents"
    // on a screen whose activity log named twelve.
    const plan = visualPlan(shiftCoverage);
    const block = plan.global.find((b) => b.kind === 'actor_summary');
    expect(block).toBeDefined();
    expect(block!.items).toEqual(['agent.one', 'person.dana']);
    expect(block!.fields).toContain('autonomy_tier');
  });

  it('leaves the tier bar out when every action shares one tier', () => {
    const block = visualPlan(documentReview).global.find((b) => b.kind === 'actor_summary');
    expect(block).toBeDefined();
    expect(block!.fields).not.toContain('autonomy_tier');
  });
});

describe('decisions', () => {
  it('collects the rows an action is waiting on', () => {
    const block = visualPlan(shiftCoverage).global.find((b) => b.kind === 'decision_cards');
    expect(block).toBeDefined();
    expect(block!.items).toEqual(['gap:g1', 'gap:g2']);
  });

  it('skips the decisions view when no action declares a condition', () => {
    const skip = visualPlan(thinSpec).globalSkipped.find((s) => s.kind === 'decision_cards');
    expect(skip).toBeDefined();
    expect(skip!.reason).toBe('no_candidate_data');
  });
});

describe('caps', () => {
  const plan = visualPlan(overCapSpec);

  it('trims timeline lanes and reports the total so the rest stays reachable', () => {
    const block = plan.screens.find((s) => s.screen === 'board')?.blocks.find((b) => b.kind === 'timeline');
    expect(block).toBeDefined();
    expect(block!.items).toHaveLength(MAX_TIMELINE_LANES);
    expect(block!.capped).toEqual({ shown: MAX_TIMELINE_LANES, total: 30 });
  });

  it('trims bars the same way', () => {
    const block = plan.screens.find((s) => s.screen === 'cases')?.blocks.find((b) => b.kind === 'comparison_bars');
    expect(block).toBeDefined();
    expect(block!.items).toHaveLength(MAX_BAR_ROWS);
    expect(block!.capped!.total).toBe(30);
  });

  it('leaves blocks under the cap untrimmed, so the cap is a limit and not a target', () => {
    const block = visualPlan(shiftCoverage).screens
      .find((s) => s.screen === 'today')?.blocks.find((b) => b.kind === 'timeline');
    expect(block!.capped).toBeNull();
    expect(block!.items.length).toBeLessThan(MAX_TIMELINE_LANES);
  });

  it('never draws more funnel stages than the cap', () => {
    for (const f of ALL_FIXTURES) {
      for (const s of visualPlan(f.spec).screens) {
        for (const b of s.blocks.filter((x) => x.kind === 'funnel')) {
          expect(b.items.length).toBeLessThanOrEqual(MAX_FUNNEL_STAGES);
        }
      }
    }
  });
});

describe('nothing is invented, and private stays private', () => {
  it('every id a block names exists in the spec it came from', () => {
    for (const f of ALL_FIXTURES) {
      const plan = visualPlan(f.spec);
      const entities = entitiesOf(f.spec);
      const rowIds = new Set(entities.flatMap((e) => e.rows.map((r) => `${e.key}:${String(r.id)}`)));
      const bareIds = new Set(entities.flatMap((e) => e.rows.map((r) => String(r.id))));
      const workIds = new Set(f.spec.events.map((e) => e.work_id));
      const actorIds = new Set(f.spec.events.map((e) => e.actor.id));
      for (const block of allBlocks(plan)) {
        // items are values, not row ids. `kpi_band`'s are measure names; the test below holds
        // it to the equivalent promise, that every FIELD it names is a field the entity has.
        if (block.kind === 'funnel' || block.kind === 'status_pills' || block.kind === 'kpi_band') continue;
        for (const id of block.items) {
          expect(
            rowIds.has(id) || bareIds.has(id) || workIds.has(id) || actorIds.has(id),
          ).toBe(true);
        }
      }
    }
  });

  it('never puts a private field in any block of any fixture', () => {
    // documentReview carries one. The contract says the row holds no value for it at all, so a
    // chart of it could only be a chart of nothing presented as something.
    for (const f of ALL_FIXTURES) {
      const privateKeys = entitiesOf(f.spec)
        .flatMap((e) => e.fields.filter((x) => x.type === 'private').map((x) => x.key));
      if (!privateKeys.length) continue;
      for (const block of allBlocks(visualPlan(f.spec))) {
        for (const key of privateKeys) expect(block.fields).not.toContain(key);
      }
    }
    // Proves the loop above had something to find, rather than passing on an empty set.
    expect(entitiesOf(documentReview).flatMap((e) => e.fields.filter((x) => x.type === 'private'))).toHaveLength(1);
  });

  it('refuses a private field even when a spec wrongly puts a value in one', () => {
    /*
     * The case the fixture cannot cover, found by mutation: allowing `private` into quote blocks
     * changed nothing, because a well-formed spec leaves those rows empty and the length check
     * then rejects them anyway. So the guard was never exercised by the one spec that obeys the
     * rule, which is the wrong way round. A spec is an agent-written document a student may have
     * edited; "the contract says the value is absent" is not a reason the renderer may rely on.
     */
    const leaky = {
      ...documentReview,
      entities: {
        doc: {
          label: 'Document', plural: 'Documents', status: 'state',
          fields: [
            { key: 'state', type: 'enum', labels: { draft: 'Draft', reviewed: 'Reviewed' } },
            { key: 'holder', type: 'private', shown_as: 'Held under the retention rule' },
          ],
          rows: [
            { id: 'doc1', state: 'draft', holder: 'B'.repeat(300) },
            { id: 'doc2', state: 'reviewed', holder: 'C'.repeat(300) },
          ],
        },
      },
    } as typeof documentReview;
    expect(validateDemoSpecShape(leaky)).toEqual([]);

    for (const block of allBlocks(visualPlan(leaky))) {
      expect(block.fields).not.toContain('holder');
    }
  });

  it('quotes long text instead of charting it', () => {
    const block = visualPlan(documentReview).screens
      .find((s) => s.screen === 'docs')?.blocks.find((b) => b.kind === 'quote_block');
    expect(block).toBeDefined();
    expect(block!.fields).toEqual(['summary']);
  });
});

describe('the rules carry no domain knowledge', () => {
  const SRC = path.join(__dirname, '..', 'demoVisual');
  const sources = fs.readdirSync(SRC).filter((f) => f.endsWith('.ts'))
    .map((f) => ({ f, text: fs.readFileSync(path.join(SRC, f), 'utf8') }));

  it('reads the rule source, so the sweep below cannot pass by scanning nothing', () => {
    expect(sources.map((s) => s.f).sort()).toEqual(['demoRecap.ts', 'specReaders.ts', 'visualPlan.ts', 'visualRules.ts']);
    expect(sources.every((s) => s.text.length > 500)).toBe(true);
  });

  it('names no domain term from any fixture or from the reference', () => {
    // The reference target is one project in one domain. Nothing in the engine may depend on it.
    const banned = [
      'shiftfill', 'hygienist', 'dental', 'gap', 'deal', 'work_order', 'crew', 'offer', 'doc',
    ];
    for (const { f, text } of sources) {
      // Comments are where domain words legitimately appear as examples, so they are stripped
      // first. Checking the whole file would fail on the word "deal" inside a sentence and would
      // then be loosened until it checked nothing.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const word of banned) {
        expect({ file: f, word, found: new RegExp(`['"\`]${word}['"\`]`, 'i').test(code) })
          .toEqual({ file: f, word, found: false });
      }
    }
  });
});
