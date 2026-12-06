/**
 * Every visual the rules can ask for is drawn by the engine.
 *
 * ## The defect this exists for
 *
 * `visualPlan` emitted `target_bar`, `matrix` and `quote_block` blocks that **nothing read**. The
 * target bar had a renderer in the engine that no call site ever invoked; the other two had no
 * renderer at all. Nothing failed: no error, no warning, just a picture that never appeared.
 *
 * Every test pointed the same way. `visualPlan.test.ts` proved the rules CHOSE a block,
 * `demoEngineVisual.test.ts` proved the blocks it knew about were drawn, and both were green
 * while three of ten visuals were decided and discarded. The missing assertion was the other
 * direction: for every kind the rules can produce, something renders it.
 *
 * ## How it is checked
 *
 * The map below is the contract between the two halves, and the first test asserts it names
 * EXACTLY the kinds the rules define, so adding a kind forces a decision here rather than
 * silently joining the discarded three.
 */
import { JSDOM, VirtualConsole } from './jsdomForTests';
import { demoKitFiles } from '../demoKit';
import { DEMO_KIT_ENGINE_PATH } from '../connectedDemoStory';
import { visualPlan } from '../demoVisual/visualPlan';
import { VISUAL_KINDS, type VisualKind } from '../demoVisual/visualRules';
import { ALL_FIXTURES } from './visualFixtures';

const SPEC_TAG = '<script type="application/json" id="demo-spec">{}</script>';
const ENGINE = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH)!.content;

/** What each visual looks like once drawn. One entry per kind, enforced below. */
const DRAWN_AS: Record<VisualKind, string> = {
  timeline: '.chart svg .lane',
  status_pills: '.tiles .tile',
  // Two legitimate forms: inline in a table cell, and as a measured tile on a home screen.
  target_bar: '.vbar, .tile.measured',
  funnel: '.funnel .stage',
  step_path: '.steps .step',
  comparison_bars: '.bars .brow',
  matrix: 'table.matrix',
  decision_cards: '.dcard',
  actor_summary: '.actors .actor',
  quote_block: '.quote blockquote',
  kpi_band: '.kpis .kpi',
  route_map: '.route .rail .rnode',
};

function render(spec: unknown, hash: string): Document {
  const html = ENGINE.replace(
    SPEC_TAG,
    `<script type="application/json" id="demo-spec">${JSON.stringify(spec)}</script>`,
  );
  const vc = new VirtualConsole();
  const errors: string[] = [];
  vc.on('jsdomError', (e: Error) => errors.push(e.message));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', virtualConsole: vc, url: `https://example.test/d#${hash}`,
  });
  expect(errors).toEqual([]);
  return dom.window.document;
}

describe('the map between the rules and the engine is complete', () => {
  it('names exactly the kinds the rules define, so a new one cannot be forgotten', () => {
    expect(Object.keys(DRAWN_AS).sort()).toEqual([...VISUAL_KINDS].sort());
  });
});

describe('every block the rules emit reaches the page', () => {
  /*
   * Built from the plans themselves rather than from a list written by hand, so a fixture that
   * stops producing a kind quietly shrinks the sweep instead of failing it. The guard below
   * catches that.
   */
  const cases: Array<[string, string, VisualKind, unknown]> = [];
  for (const { name, spec } of ALL_FIXTURES) {
    const plan = visualPlan(spec);
    for (const screen of plan.screens) {
      for (const block of screen.blocks) {
        cases.push([name, screen.screen, block.kind, spec]);
      }
    }
  }

  it('the sweep covers every kind at least once across the fixtures', () => {
    // Without this, deleting a renderer AND the fixture that exercised it would pass.
    const covered = new Set(cases.map((c) => c[2]));
    expect([...covered].sort()).toEqual([...VISUAL_KINDS].sort());
  });

  it.each(cases)('%s / %s draws %s', (_fixture, screen, kind, spec) => {
    const doc = render(spec, screen);
    const found = doc.querySelectorAll(DRAWN_AS[kind]).length;
    expect({ kind, screen, drawn: found > 0 }).toEqual({ kind, screen, drawn: true });
  });
});

describe('the three that were planned and never drawn', () => {
  const maintenance = ALL_FIXTURES.find((f) => f.name === 'maintenanceQueue')!.spec;
  const docs = ALL_FIXTURES.find((f) => f.name === 'documentReview')!.spec;

  it('a meter prints its value AND its target, not a bare bar', () => {
    // Rule 2: "85 min" and "29 min" look alike until the target is beside them.
    const doc = render(maintenance, 'orders');
    const bar = doc.querySelector('.vbar');
    expect(bar).not.toBeNull();
    const text = (bar!.textContent || '').replace(/\s+/g, ' ');
    expect(text).toContain('/ 240 min');
  });

  it('marks a value over its target in shape as well as colour', () => {
    const doc = render(maintenance, 'orders');
    const over = doc.querySelectorAll('.vbar.over');
    expect(over.length).toBeGreaterThan(0);
    // A word, not just a colour, so the meaning survives greyscale and colour blindness.
    expect((over[0].textContent || '')).toContain('over');
  });

  it('draws the join entity as a matrix, with a dash where nothing was recorded', () => {
    const doc = render(maintenance, 'crews');
    const matrix = doc.querySelector('table.matrix');
    expect(matrix).not.toBeNull();
    // Nothing recorded and zero recorded are different claims; only one is in the data.
    expect((matrix!.textContent || '')).toContain('—');
  });

  it('quotes long text instead of charting or truncating it', () => {
    const doc = render(docs, 'docs');
    const quote = doc.querySelector('.quote blockquote');
    expect(quote).not.toBeNull();
    expect((quote!.textContent || '').length).toBeGreaterThan(100);
  });

  it('never quotes a private field, even when a spec wrongly fills one', () => {
    const leaky = {
      ...docs,
      entities: {
        doc: {
          label: 'Document', plural: 'Documents', status: 'state', title: 'state',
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
    };
    const doc = render(leaky, 'docs');
    expect(doc.body.querySelector('.quote')).toBeNull();
    expect((doc.getElementById('app')?.textContent || '')).not.toContain('BBB');
  });
});
