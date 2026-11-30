/**
 * The board: the first screen archetype in this engine that is not a table.
 *
 * Ali, 2026-11-30: every demo was coming out as the same app with different nouns, because the
 * engine knew six screen types and the generator always emitted the same five of them. A
 * business whose work MOVES was getting a table with a status column, which answers "what are
 * the records" rather than the question that business asks every morning, "where is everything
 * stuck".
 *
 * These tests hold the board to the things that make it honest rather than decorative: the
 * stages are the business's own, in the business's own order, an empty stage still draws, and a
 * spec that claims a board it cannot support degrades to a table instead of rendering nothing.
 */
import fs from 'fs';
import path from 'path';
import { JSDOM, VirtualConsole } from './jsdomForTests';

const ENGINE = fs.readFileSync(path.resolve(__dirname, '../demoKitAssets/index.html'), 'utf8');
const SPEC_TAG = '<script type="application/json" id="demo-spec">{}</script>';

const SPEC = {
  schema_version: 2,
  environment: 'demo',
  app: {
    name: 'ShiftFill',
    descriptor: 'shift cover',
    persona: { name: 'Dana Reyes', role: 'Ops lead' },
    operating_model: {
      kind: 'pipeline',
      why: 'Every gap moves from open to offered to accepted before it is assigned.',
      evidence: [{ entity: 'gap', field: 'state' }],
    },
  },
  nav: [{ group: 'Work', items: [{ screen: 'pipeline', label: 'Gaps', icon: 'grid' }] }],
  screens: {
    pipeline: {
      type: 'board',
      title: 'Where every gap is',
      entity: 'gap',
      stages: 'state',
      facts: ['office', 'starts_at'],
    },
  },
  entities: {
    gap: {
      label: 'Gap',
      plural: 'Gaps',
      table: 'gap',
      title: 'name',
      status: 'state',
      columns: ['office', 'state'],
      fields: [
        { key: 'name', label: 'Gap', type: 'text' },
        { key: 'office', label: 'Office', type: 'text' },
        { key: 'starts_at', label: 'Starts', type: 'text' },
        {
          key: 'state',
          label: 'Stage',
          type: 'enum',
          // Deliberately NOT alphabetical: this is the business's order and the board must keep it.
          values: ['open', 'offered', 'accepted', 'assigned'],
          labels: { open: 'Open', offered: 'Offered', accepted: 'Accepted', assigned: 'Assigned' },
          tones: { open: 'att', assigned: 'ok' },
        },
      ],
      rows: [
        { id: 'g1', name: 'Mon AM Riverside', office: 'Riverside', starts_at: '8:30 AM', state: 'open' },
        { id: 'g2', name: 'Mon PM Riverside', office: 'Riverside', starts_at: '1:00 PM', state: 'open' },
        { id: 'g3', name: 'Tue AM Oakfield', office: 'Oakfield', starts_at: '8:00 AM', state: 'offered' },
        { id: 'g4', name: 'Wed AM Oakfield', office: 'Oakfield', starts_at: '8:00 AM', state: 'assigned' },
      ],
    },
  },
  events: [],
};

function boot(spec: unknown, hash = '#pipeline') {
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
     * The warning is captured off the page's OWN console rather than through the virtual
     * console's `warn` event, which the typed wrapper does not expose. Replacing the method is
     * also the more direct assertion: it proves the engine called `console.warn`, which is the
     * behaviour the degrade path promises, rather than proving a console plumbing event fired.
     */
    beforeParse(window: { console: { warn: (...args: unknown[]) => void } }) {
      window.console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
    },
  } as any);
  expect(errors).toEqual([]);
  return { doc: dom.window.document as Document, warnings };
}

describe('the board', () => {
  it('draws one column per stage, in the order the business declared them', () => {
    const { doc } = boot(SPEC);
    const headings = Array.from(doc.querySelectorAll('.board .bcol > h3 span:first-child')).map(
      (n) => n.textContent,
    );
    // Not sorted, not re-grouped: the enum's own order.
    expect(headings).toEqual(['Open', 'Offered', 'Accepted', 'Assigned']);
  });

  it('counts each stage from the rows, so the number cannot disagree with the cards', () => {
    const { doc } = boot(SPEC);
    const cols = Array.from(doc.querySelectorAll('.board .bcol'));
    for (const col of cols) {
      const stated = Number(col.querySelector('h3 .n')!.textContent);
      expect(col.querySelectorAll('.bcard').length).toBe(stated);
    }
    expect(cols.map((c) => c.querySelector('h3 .n')!.textContent)).toEqual(['2', '1', '0', '1']);
  });

  /*
   * The one that caught a real mistake while this was being written. Hiding empty columns made
   * a four stage pipeline with a blockage look like a tidy three stage one.
   */
  it('still draws a stage that nothing is sitting in, because that is a fact about the business', () => {
    const { doc } = boot(SPEC);
    const accepted = Array.from(doc.querySelectorAll('.board .bcol')).find(
      (c) => c.querySelector('h3 span')!.textContent === 'Accepted',
    )!;
    expect(accepted).toBeDefined();
    expect(accepted.querySelector('.empty')!.textContent).toBe('None');
  });

  it('carries the stage tone, so the board and the table agree about what needs attention', () => {
    const { doc } = boot(SPEC);
    const cols = Array.from(doc.querySelectorAll('.board .bcol'));
    expect(cols[0].classList.contains('att')).toBe(true);   // open
    expect(cols[3].classList.contains('att')).toBe(false);  // assigned
  });

  it('every card opens the record it stands for', () => {
    const { doc } = boot(SPEC);
    const hrefs = Array.from(doc.querySelectorAll('.board .bcard')).map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).toHaveLength(4);
    for (const h of hrefs) expect(h).toMatch(/^#gap-g\d$/);
  });

  it('shows the facts the spec asked for, and never repeats the stage on the card', () => {
    const { doc } = boot(SPEC);
    const first = doc.querySelector('.board .bcard')!;
    expect(first.querySelector('strong')!.textContent).toBe('Mon AM Riverside');
    const facts = Array.from(first.querySelectorAll('.f')).map((n) => n.textContent);
    expect(facts).toEqual(['Riverside', '8:30 AM']);
    // The column already says the stage. Printing it on the card too is noise.
    expect(first.textContent).not.toContain('Open');
  });

  it('escapes what the spec supplies, like every other screen', () => {
    const hostile = JSON.parse(JSON.stringify(SPEC));
    hostile.entities.gap.rows[0].name = '"><img src=x onerror=alert(1)>';
    const { doc } = boot(hostile);
    expect(doc.querySelector('#app img')).toBeNull();
  });

  /*
   * A spec can only reach this state by being hand-edited past the contract, since
   * `validateOperatingModel` refuses a staged claim with no staged field. When it happens, a
   * client is still looking at the screen, so it degrades to the records rather than to an
   * error, and says why on the console for whoever is debugging it.
   */
  it('degrades to the table when the field it was told to stage by is not an enum', () => {
    const broken = JSON.parse(JSON.stringify(SPEC));
    broken.screens.pipeline.stages = 'office'; // a text field: no values to make stages from
    const { doc, warnings } = boot(broken);
    expect(doc.querySelector('.board')).toBeNull();
    expect(doc.querySelectorAll('tbody tr').length).toBe(4);
    expect(warnings.join(' ')).toContain('rendering as a list');
  });
});
