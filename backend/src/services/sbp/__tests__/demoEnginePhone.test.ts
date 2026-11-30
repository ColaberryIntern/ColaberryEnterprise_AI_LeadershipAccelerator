/**
 * The demo on a phone (Ali, 2026-11-25: the client demo needs a phone view).
 *
 * At 390px the menu used to fill the whole first screen before any content, and every table was
 * 560px wide. Each table cell now carries its column name so a row can be shown as a labelled
 * stack.
 *
 * The menu itself was a fold-away box on a phone until 2026-11-29, when the rail became tabs
 * across the top on Ali's call. A tab strip needs no fold: it is one row that scrolls sideways,
 * and it is the same row on a phone and on a desktop, so the tests below assert the sections are
 * REACHABLE and marked at both widths rather than asserting a button that no longer exists.
 *
 * Booted in jsdom like demoEngineTrust.test.ts. jsdom has no layout, so the stylesheet rules are
 * asserted as text and the behaviour (open or folded, labels) on the rendered DOM.
 */
import fs from 'fs';
import path from 'path';
import { JSDOM, VirtualConsole } from './jsdomForTests';

const ENGINE = fs.readFileSync(path.resolve(__dirname, '../demoKitAssets/index.html'), 'utf8');
const SPEC_TAG = '<script type="application/json" id="demo-spec">{}</script>';

const SPEC = {
  schema_version: 2,
  environment: 'demo',
  app: { name: 'ShiftFill', descriptor: 'shift cover', persona: { name: 'Dana Reyes', role: 'Ops lead' } },
  nav: [
    { group: 'Work', items: [{ screen: 'shifts', label: 'Open shifts', icon: 'list' }, { screen: 'activity', label: 'Activity log', icon: 'list' }] },
  ],
  screens: {
    shifts: { type: 'list', entity: 'shift', title: 'Open shifts' },
    activity: { type: 'feed', title: 'Activity log' },
  },
  entities: {
    shift: {
      label: 'Shift', plural: 'Shifts', table: 'shift', title: 'name', status: 'state', columns: ['hours', 'state'],
      fields: [
        { key: 'name', label: 'Shift', type: 'text' },
        { key: 'hours', label: 'Hours', type: 'text' },
        { key: 'state', label: 'Status', type: 'enum', values: ['open', 'filled'], tones: { filled: 'ok' }, labels: { open: 'Open', filled: 'Filled' } },
      ],
      rows: [{ id: 's1', name: 'Saturday night', hours: '8', state: 'open' }],
    },
  },
  events: [],
};

function boot(phone: boolean, hash = '') {
  const html = ENGINE.replace(SPEC_TAG, `<script type="application/json" id="demo-spec">${JSON.stringify(SPEC)}</script>`);
  const vc = new VirtualConsole();
  const errors: string[] = [];
  vc.on('jsdomError', (e: Error) => errors.push(e.message));
  const dom = new JSDOM(html, {
    url: `https://view.test/demo/${hash}`,
    runScripts: 'dangerously',
    virtualConsole: vc,
    beforeParse(window: any) {
      window.matchMedia = (q: string) => ({ matches: phone && q === '(max-width: 640px)', media: q, addListener() {}, removeListener() {} });
    },
  } as any);
  expect(errors).toEqual([]);
  return dom.window.document as Document;
}

describe('the demo on a phone', () => {
  it('shows every section as a tab on a phone, with nothing folded away', () => {
    const doc = boot(true, '#shifts');
    const tabs = doc.querySelector('nav.tabs')!;
    expect(tabs).not.toBeNull();
    expect(Array.from(tabs.querySelectorAll('a .lbl')).map((n) => n.textContent))
      .toEqual(['Open shifts', 'Activity log']);
    /*
     * The point of the change, asserted directly: a phone reader can see the sections rather
     * than having to know to open something. A fold-away menu passing this test would mean the
     * old behaviour had come back.
     */
    expect(doc.querySelector('details.navbox')).toBeNull();
    expect(tabs.querySelector('a[aria-current="page"] .lbl')!.textContent).toBe('Open shifts');
  });

  it('shows the SAME tabs on a wide screen, marked the same way', () => {
    const doc = boot(false, '#shifts');
    const wide = Array.from(doc.querySelectorAll('nav.tabs a .lbl')).map((n) => n.textContent);
    expect(wide).toEqual(['Open shifts', 'Activity log']);
    expect(doc.querySelector('a[aria-current="page"]')!.textContent).toContain('Open shifts');
    // No rail, at any width. The 232px it held is the whole reason for the change.
    expect(doc.querySelector('.rail')).toBeNull();
    expect(doc.querySelector('.shell')).toBeNull();
  });

  it('every table cell but the title carries its column name, for the stacked row', () => {
    const doc = boot(true, '#shifts');
    const cells = Array.from(doc.querySelectorAll('tbody td'));
    expect(cells.length).toBeGreaterThan(1);
    for (const td of cells) {
      if (td.classList.contains('title')) expect(td.hasAttribute('data-label')).toBe(false);
      else expect(td.getAttribute('data-label')).toBeTruthy();
    }
    expect(cells.map((c) => c.getAttribute('data-label'))).toEqual(expect.arrayContaining(['Hours', 'Status']));
  });

  it('a column name is escaped like everything else the spec supplies', () => {
    const hostile = JSON.parse(JSON.stringify(SPEC));
    hostile.entities.shift.fields[1].label = '"><img src=x onerror=alert(1)>';
    const html = ENGINE.replace(SPEC_TAG, `<script type="application/json" id="demo-spec">${JSON.stringify(hostile)}</script>`);
    const dom = new JSDOM(html, { url: 'https://view.test/demo/#shifts', runScripts: 'dangerously', virtualConsole: new VirtualConsole() } as any);
    expect(dom.window.document.querySelector('#app img')).toBeNull();
  });

  it('the phone rules exist and stay inside the phone breakpoint', () => {
    const phoneBlock = ENGINE.slice(ENGINE.indexOf('@media (max-width: 640px)'));
    const block = phoneBlock.slice(0, phoneBlock.indexOf('\n}') + 2);
    for (const rule of ['.top-in { padding: 10px 16px 0; }', 'thead { display: none; }', 'td::before { content: attr(data-label)', 'table, tbody { display: block;', 'td.title { display: block; text-align: left; font-weight: 600; white-space: normal;', 'dl.facts { grid-template-columns: minmax(0, 1fr);']) {
      expect(block).toContain(rule);
    }
    // Outside the breakpoint tables keep their desktop width.
    expect(ENGINE).toContain('table { width: 100%; min-width: 560px;');
    /*
     * NOTHING scrolls sideways, at any width (Ali, 2026-11-29: "There should never be
     * horizontal scrolling"). The tab strip wraps onto another line instead, and the path of
     * steps wraps too. Both of these read as "more content" rather than hiding it behind a
     * scrollbar, which is what they did when they were first written.
     */
    expect(ENGINE).toContain('nav.tabs { display: flex; flex-wrap: wrap;');
    expect(ENGINE).not.toContain('nav.tabs { display: flex; gap: 2px; overflow-x: auto;');
    expect(ENGINE).toContain('.steps { display: flex; flex-wrap: wrap;');
  });

  /**
   * Every rule that stops something scrolling sideways, in one place.
   *
   * These are asserted as TEXT, which is weak, and they are here anyway: each one was found by
   * measuring a real browser at a width nobody had looked at, and losing any of them puts the
   * scrollbar back in a band of widths that no other test visits. jsdom has no layout, so it
   * cannot measure the thing itself; this at least makes a silent deletion loud.
   *
   * The one that nearly got away: removing `overflow-wrap: anywhere` from `td` changes NOTHING
   * at 768px, which was the width I first checked it at. It puts 30 to 70px of sideways scroll
   * back at 660 to 700. A mutation is only as good as the widths it is measured across.
   */
  it('keeps every rule that stops a sideways scrollbar, and says which width each one is for', () => {
    const rules: Array<[string, string]> = [
      ['a four column table shrinking below its longest unbreakable run', 'vertical-align: middle; overflow-wrap: anywhere;'],
      ['a column heading that would otherwise set the floor, 641 to 900', 'th { white-space: normal; }'],
      ['cell padding, four columns of it, 641 to 900', 'th, td { padding-left: 8px; padding-right: 8px; }'],
      ['a status pill holding two words together, 641 to 900', 'td .pill { white-space: normal; }'],
      ['the chart floor that put the scrollbar there, under 760', '.scroller > svg { min-width: 0; }'],
      ['the small-tablet block the chart width agrees with', '@media (max-width: 760px) {'],
      ['the chart drawn at the width it has, not 920 scaled into it', 'if (vw > 760) return 920;'],
    ];
    for (const [why, rule] of rules) expect({ why, present: ENGINE.includes(rule) }).toEqual({ why, present: true });
  });
});
