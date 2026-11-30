/**
 * The monitor: for a business that watches numbers against limits, the breach list IS the app.
 *
 * `monitor` was one of four operating models with no archetype behind it, so a business whose
 * whole job is noticing what is about to break rendered as a table of rows in insertion order,
 * with the one number that matters as a column somewhere to the right. The question it exists to
 * answer, "what is past the line and how far", took reading every row.
 *
 * The fixture's numbers are chosen so the orderings can be told apart: insertion order, sorted
 * order and worst-first order are three different answers here, which is the only way a test can
 * see that the sort is doing anything.
 */
import { JSDOM, VirtualConsole } from './jsdomForTests';
import { demoKitFiles } from '../demoKit';
import { DEMO_KIT_ENGINE_PATH } from '../connectedDemoStory';

/*
 * The ASSEMBLED engine, not the raw `index.html`: the source file has no visual planner in it,
 * so a test that reads it gets `PLAN = null` and every planned visual disappears while the
 * layout assertions still pass.
 */
const ENGINE = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH)!.content;
const SPEC_TAG = '<script type="application/json" id="demo-spec">{}</script>';

const SPEC = {
  schema_version: 2,
  environment: 'demo',
  app: {
    name: 'Line Watch',
    descriptor: 'Watches response times against what was promised.',
    accent: '#C20E1E',
    persona: { name: 'Dana', role: 'Operator' },
    clock: 'Tuesday, 7:42 AM',
    operating_model: {
      kind: 'monitor',
      why: 'Each ticket has a promised answer time, and the work is the ones about to miss it.',
      evidence: [{ entity: 'ticket', field: 'minutes_open' }, { entity: 'ticket', field: 'opened_at' }],
    },
  },
  nav: [{ group: 'Signals', items: [{ screen: 'monitor', label: 'Response times', icon: 'grid' }] }],
  screens: {
    monitor: {
      type: 'monitor',
      title: 'Response times against the promise',
      entity: 'ticket',
      measure: 'minutes_open',
      columns: ['customer', 'minutes_open', 'status'],
    },
  },
  entities: {
    ticket: {
      label: 'Ticket',
      plural: 'Tickets',
      title: 'customer',
      columns: ['customer', 'minutes_open', 'status'],
      fields: [
        { key: 'customer', label: 'Customer', type: 'text' },
        { key: 'opened_at', label: 'Opened', type: 'datetime' },
        // The limit is 30, and the business asked to be told at 24.
        { key: 'minutes_open', label: 'Minutes open', type: 'meter', max: 30, warn: 24, unit: 'min' },
        {
          key: 'status',
          label: 'Status',
          type: 'enum',
          values: ['open', 'answered'],
          tones: { open: 'attention', answered: 'ok' },
        },
      ],
      rows: [
        // Insertion order is deliberately neither sorted nor worst-first.
        { id: 't1', customer: 'Alder Freight', opened_at: '2026-01-05T07:00:00Z', minutes_open: 12, status: 'open' },
        { id: 't2', customer: 'Brightwell', opened_at: '2026-01-05T06:20:00Z', minutes_open: 41, status: 'open' },
        { id: 't3', customer: 'Cardew Ltd', opened_at: '2026-01-05T07:10:00Z', minutes_open: 26, status: 'open' },
        { id: 't4', customer: 'Dunmore', opened_at: '2026-01-05T07:30:00Z', minutes_open: 3, status: 'answered' },
        { id: 't5', customer: 'Eastgate', opened_at: '2026-01-05T06:55:00Z', minutes_open: 30, status: 'open' },
      ],
    },
  },
  events: [],
};

function boot(spec: unknown, hash = '#monitor') {
  const html = ENGINE.replace(
    SPEC_TAG,
    `<script type="application/json" id="demo-spec">${JSON.stringify(spec)}</script>`,
  );
  const vc = new VirtualConsole();
  const errors: string[] = [];
  const warnings: string[] = [];
  vc.on('jsdomError', (e: Error) => errors.push(e.message));
  const dom = new JSDOM(html, {
    url: `https://view.test/demo/${hash}`,
    runScripts: 'dangerously',
    virtualConsole: vc,
    /*
     * The page's own console, replaced before the page runs. `virtualConsole.on('warn')` is not
     * in jsdom's event list and does not typecheck, and this is the stronger assertion anyway:
     * it captures what the ENGINE called, not what jsdom chose to forward.
     */
    beforeParse(window: { console: { warn: (...args: unknown[]) => void } }) {
      window.console.warn = (...args: unknown[]) => warnings.push(args.join(' '));
    },
  } as never);
  expect(errors).toEqual([]);
  return { doc: dom.window.document as Document, warnings };
}

/** The rows of one section, in the order they are drawn. */
const rowsOf = (section: Element): string[] =>
  Array.from(section.querySelectorAll('tbody tr')).map((tr) => tr.querySelector('td, th')!.textContent!.trim());

describe('the monitor', () => {
  it('splits the work at the line the business drew, breaches first', () => {
    const { doc } = boot(SPEC);
    const sections = Array.from(doc.querySelectorAll('section.card.grp'));
    const headings = sections.map((s) => s.querySelector('h2')!.textContent);
    // "Over or approaching" because this field states a warn at 24 as well as a limit at 30.
    // Calling that group "past the limit" would be a false statement about the row at 26.
    expect(headings).toEqual(['Over or approaching the limit', 'Within the limit']);
  });

  it('orders each side worst first, which is neither insertion nor sorted order', () => {
    const { doc } = boot(SPEC);
    const sections = Array.from(doc.querySelectorAll('section.card.grp'));
    /*
     * The business asked to be told at 24, so 41, 30 and 26 are all on the attention side, worst
     * first. Insertion order would start with Alder Freight at 12 and sorted-by-id order would
     * start with Alder too, so neither can produce this.
     */
    expect(rowsOf(sections[0])).toEqual(['Brightwell', 'Eastgate', 'Cardew Ltd']);
    expect(rowsOf(sections[1])).toEqual(['Alder Freight', 'Dunmore']);
  });

  it('treats landing exactly on the limit as meeting it, when no warn is stated', () => {
    /*
     * Eastgate is at 30 against a limit of 30. With no earlier warning point there is nothing to
     * have crossed, and a naive `>=` would tell a viewer the business missed a promise it kept.
     */
    const spec = JSON.parse(JSON.stringify(SPEC));
    delete spec.entities.ticket.fields[2].warn;
    const { doc } = boot(spec);
    const sections = Array.from(doc.querySelectorAll('section.card.grp'));
    expect(sections[0].querySelector('h2')!.textContent).toBe('Over the limit');
    expect(rowsOf(sections[0])).toEqual(['Brightwell']);
    expect(rowsOf(sections[1])).toContain('Eastgate');
  });

  it('counts each side, and the count matches the rows under it', () => {
    const { doc } = boot(SPEC);
    const counted = Array.from(doc.querySelectorAll('section.card.grp')).map((c) => ({
      stated: Number(c.querySelector('.card-head .pill')!.textContent),
      rows: c.querySelectorAll('tbody tr').length,
    }));
    expect(counted).toEqual([{ stated: 3, rows: 3 }, { stated: 2, rows: 2 }]);
  });

  it('marks the breach side as needing attention, and the other side not', () => {
    const { doc } = boot(SPEC);
    const sections = Array.from(doc.querySelectorAll('section.card.grp'));
    expect(sections[0].className).toContain('att');
    expect(sections[1].className).not.toContain('att');
  });

  it('draws the measure as a bar on every row, not as a number to do arithmetic on', () => {
    const { doc } = boot(SPEC);
    // The planner plans a target bar for a meter with a stated max, so the cells carry one.
    expect(doc.querySelectorAll('section.card.grp .vbar, section.card.grp .meter').length)
      .toBeGreaterThanOrEqual(5);
  });

  it('keeps the measure visible even when the spec\'s columns leave it out', () => {
    const spec = JSON.parse(JSON.stringify(SPEC));
    spec.screens.monitor.columns = ['customer', 'status'];
    const { doc } = boot(spec);
    const headers = Array.from(doc.querySelectorAll('thead th')).map((th) => th.textContent);
    expect(headers).toContain('Minutes open');
  });

  it('says NOTHING IS OVER rather than drawing an empty alarm', () => {
    const spec = JSON.parse(JSON.stringify(SPEC));
    spec.entities.ticket.rows = spec.entities.ticket.rows.filter((r: { minutes_open: number }) => r.minutes_open < 20);
    const { doc } = boot(spec);
    const first = doc.querySelectorAll('section.card.grp')[0];
    expect(first.querySelector('.empty')!.textContent).toContain('Nothing is over the limit');
    // And an empty breach list is not dressed up as an alarm.
    expect(first.className).not.toContain('att');
  });

  it('falls back to a list, LOUDLY, when no field states a limit', () => {
    /*
     * A monitor with no threshold is an alarm with nothing behind it. The fallback is the same
     * decision the board makes for a missing stage field: render what the data supports and say
     * why on the console, because a silent fallback to tables is the defect this whole change
     * exists to end.
     */
    const spec = JSON.parse(JSON.stringify(SPEC));
    spec.entities.ticket.fields[2] = { key: 'minutes_open', label: 'Minutes open', type: 'number' };
    const { doc, warnings } = boot(spec);
    expect(doc.querySelectorAll('section.card.grp').length).toBe(0);
    expect(doc.querySelector('table')).not.toBeNull();
    expect(warnings.join(' ')).toContain('no measured field');
  });

  it('falls back when the measure names a field that does not exist', () => {
    const spec = JSON.parse(JSON.stringify(SPEC));
    spec.screens.monitor.measure = 'invented';
    const { doc, warnings } = boot(spec);
    expect(doc.querySelectorAll('section.card.grp').length).toBe(0);
    expect(warnings.join(' ')).toContain('invented');
  });
});
