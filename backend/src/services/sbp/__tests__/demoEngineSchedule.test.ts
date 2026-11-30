/**
 * The schedule: for a business whose work lands on a clock, the calendar IS the app.
 *
 * ShiftFill is the real case and the reason this exists. Its records carry `starts_at`,
 * `ends_at`, `shift_date`, an office and a coverage status, which is a coverage business by any
 * reading, and it was rendering as six tables with a status column. The one picture that could
 * answer "what is still uncovered and how long is left" was a block on a different screen.
 *
 * The field shapes below are taken from the live production spec, not invented, so a change
 * that works here is a change that works on the demo a client actually opens.
 */
import { JSDOM, VirtualConsole } from './jsdomForTests';
import { demoKitFiles } from '../demoKit';
import { DEMO_KIT_ENGINE_PATH } from '../connectedDemoStory';

/*
 * The ASSEMBLED engine, not the raw `index.html`.
 *
 * The source file has no visual planner in it: `VISUAL` is inlined at generation time from
 * `demoVisual/*.ts`. A test that reads the raw file gets `PLAN = null`, every planned visual
 * silently disappears, and a screen built around the timeline passes its layout assertions
 * while drawing no timeline at all. That is exactly what happened when this suite was written.
 */
const ENGINE = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH)!.content;
const SPEC_TAG = '<script type="application/json" id="demo-spec">{}</script>';

const SPEC = {
  schema_version: 2,
  environment: 'demo',
  app: {
    name: 'ShiftFill',
    descriptor: 'shift cover',
    clock: 'Tuesday, 7:42 AM',
    persona: { name: 'Dana Reyes', role: 'Ops lead' },
    operating_model: {
      kind: 'coverage',
      why: 'Every open shift has a start time and must be filled by a hygienist before it.',
      evidence: [
        { entity: 'gap', field: 'starts_at' },
        { entity: 'gap', field: 'office' },
        { entity: 'hygienist' },
      ],
    },
  },
  source: { generated_at: '2026-11-24T13:42:00.000Z' },
  nav: [{ group: 'Work', items: [{ screen: 'coverage', label: 'Coverage', icon: 'calendar' }] }],
  screens: {
    coverage: {
      type: 'schedule',
      title: 'Coverage for today',
      subtitle: 'Every open shift, and how long is left to fill it.',
      entity: 'gap',
      group: 'office',
      columns: ['office', 'shift_window', 'status'],
    },
  },
  entities: {
    office: {
      label: 'Office', plural: 'Offices', table: 'office', title: 'name', columns: ['name'],
      fields: [{ key: 'name', label: 'Office', type: 'text' }],
      // Ids deliberately sort the OPPOSITE way round to the order the gaps present them,
      // so a test of "first seen" cannot pass by accident on a sorted list.
      rows: [{ id: 'z1', name: 'Riverside' }, { id: 'a9', name: 'Oakfield' }],
    },
    hygienist: {
      label: 'Hygienist', plural: 'Hygienists', table: 'hygienist', title: 'name',
      isPeople: true, columns: ['name'],
      fields: [{ key: 'name', label: 'Name', type: 'text' }],
      rows: [{ id: 'h1', name: 'Priya N.' }],
    },
    gap: {
      label: 'Gap', plural: 'Gaps', table: 'gap', title: 'shift_window', status: 'status',
      columns: ['office', 'shift_window', 'status'],
      fields: [
        { key: 'shift_window', label: 'Shift', type: 'text' },
        { key: 'office', label: 'Office', type: 'ref', ref: 'office' },
        { key: 'starts_at', label: 'Starts at', type: 'datetime' },
        { key: 'ends_at', label: 'Ends at', type: 'datetime' },
        {
          key: 'status', label: 'Coverage status', type: 'enum',
          values: ['uncovered', 'offered', 'covered'],
          labels: { uncovered: 'Uncovered', offered: 'Offered', covered: 'Covered' },
          tones: { uncovered: 'att', covered: 'ok' },
        },
      ],
      rows: [
        { id: 'g1', shift_window: 'Mon AM', office: 'z1', starts_at: '8:30 AM', ends_at: '2:30 PM', status: 'uncovered' },
        { id: 'g2', shift_window: 'Mon PM', office: 'z1', starts_at: '1:00 PM', ends_at: '5:00 PM', status: 'offered' },
        { id: 'g3', shift_window: 'Tue AM', office: 'a9', starts_at: '8:00 AM', ends_at: '12:00 PM', status: 'covered' },
      ],
    },
  },
  events: [],
};

function boot(spec: unknown, hash = '#coverage') {
  const html = ENGINE.replace(
    SPEC_TAG,
    `<script type="application/json" id="demo-spec">${JSON.stringify(spec)}</script>`,
  );
  const vc = new VirtualConsole();
  const errors: string[] = [];
  vc.on('jsdomError', (e: Error) => errors.push(e.message));
  const dom = new JSDOM(html, {
    url: `https://view.test/demo/${hash}`,
    runScripts: 'dangerously',
    virtualConsole: vc,
  } as any);
  expect(errors).toEqual([]);
  return dom.window.document as Document;
}

describe('the schedule', () => {
  it('leads with the title and the moment the sample is set in', () => {
    const doc = boot(SPEC);
    expect(doc.querySelector('.head h1')!.textContent).toBe('Coverage for today');
    expect(doc.querySelector('.head .pill')!.textContent).toBe('Tuesday, 7:42 AM');
  });

  it('groups the rows by what the spec named, in the order the data presents them', () => {
    const doc = boot(SPEC);
    const headings = Array.from(doc.querySelectorAll('.card-head h2')).map((n) => n.textContent);
    // Riverside first because its rows come first. Its id sorts LAST, so a sorted
    // implementation would put Oakfield first and this assertion would catch it.
    expect(headings).toEqual(['Riverside', 'Oakfield']);
  });

  it('counts each group, and the count matches the rows under it', () => {
    const doc = boot(SPEC);
    const cards = Array.from(doc.querySelectorAll('section.card.grp'));
    const counted = cards.map((c) => ({
      stated: Number(c.querySelector('.card-head .pill')!.textContent),
      rows: c.querySelectorAll('tbody tr').length,
    }));
    expect(counted).toEqual([{ stated: 2, rows: 2 }, { stated: 1, rows: 1 }]);
  });

  it('drops the grouping column from the table, since the heading already says it', () => {
    const doc = boot(SPEC);
    const headers = Array.from(doc.querySelectorAll('thead th')).map((n) => n.textContent);
    expect(headers).not.toContain('Office');
    expect(headers).toContain('Coverage status');
  });

  it('falls back to one table when the spec names nothing to group by', () => {
    const flat = JSON.parse(JSON.stringify(SPEC));
    delete flat.screens.coverage.group;
    const doc = boot(flat);
    expect(doc.querySelectorAll('section.card.grp').length).toBe(1);
    expect(doc.querySelectorAll('tbody tr').length).toBe(3);
  });

  it('ignores a group field that does not exist rather than drawing empty groups', () => {
    const bad = JSON.parse(JSON.stringify(SPEC));
    bad.screens.coverage.group = 'region';
    const doc = boot(bad);
    expect(doc.querySelectorAll('section.card.grp').length).toBe(1);
    expect(doc.querySelectorAll('tbody tr').length).toBe(3);
  });

  /*
   * The point of the whole screen. If the lanes stop drawing, a coverage business is back to
   * reading a table, which is the defect this was built to fix.
   */
  it('draws the shifts as lanes on a clock, reusing the planned timeline', () => {
    const doc = boot(SPEC);
    const svg = doc.querySelector('.head ~ svg, svg');
    expect(svg).not.toBeNull();
    const labels = Array.from(doc.querySelectorAll('.lane-name')).map((n) => n.textContent);
    expect(labels.length).toBeGreaterThanOrEqual(3);
    expect(labels.join(' ')).toContain('Mon AM');
  });

  it('escapes what the spec supplies, like every other screen', () => {
    const hostile = JSON.parse(JSON.stringify(SPEC));
    hostile.entities.office.rows[0].name = '"><img src=x onerror=alert(1)>';
    const doc = boot(hostile);
    expect(doc.querySelector('#app img')).toBeNull();
  });
});
