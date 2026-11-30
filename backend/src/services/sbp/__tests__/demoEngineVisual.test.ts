/**
 * The engine draws the plan, in a browser.
 *
 * `visualPlan.test.ts` proves what the rules decide and `visualRulesInline.test.ts` proves the
 * browser copy agrees with the Node one. Neither proves anything renders: both would stay green
 * if the engine ignored the plan entirely. So this boots the real engine over the real fixtures
 * in jsdom and reads the DOM.
 *
 * The negatives carry as much weight as the positives. A thin spec must come back as it always
 * did, a capped block must say what it is hiding, and a spec whose data is malformed must still
 * produce a page, because the tables are the part that already worked and the rules are the part
 * that is new.
 */
import { JSDOM, VirtualConsole, type JsdomInstance } from './jsdomForTests';
import { demoKitFiles } from '../demoKit';
import { DEMO_KIT_ENGINE_PATH } from '../connectedDemoStory';
import {
  shiftCoverage, thinSpec, overCapSpec, documentReview, maintenanceQueue,
} from './visualFixtures';

const SPEC_TAG = '<script type="application/json" id="demo-spec">{}</script>';
const ENGINE = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH)!.content;

interface Booted {
  dom: JsdomInstance;
  app: Element | null;
  text: string;
  all: (sel: string) => Element[];
}

function boot(spec: unknown, hash = '', viewport?: number): Booted {
  expect(ENGINE).toContain(SPEC_TAG);
  const html = ENGINE.replace(
    SPEC_TAG,
    `<script type="application/json" id="demo-spec">${JSON.stringify(spec)}</script>`,
  );
  const vc = new VirtualConsole();
  const errors: string[] = [];
  vc.on('jsdomError', (e: Error) => errors.push(e.message));

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    virtualConsole: vc,
    url: `https://example.test/demo${hash ? `#${hash}` : ''}`,
    /*
     * `window.innerWidth` is the ONE thing the chart reads about its surroundings, and jsdom
     * defaults it to 1024. Set before the engine runs, so the first render already sees it.
     */
    ...(viewport
      ? {
        beforeParse(window: { innerWidth: number; outerWidth: number }) {
          window.innerWidth = viewport;
          window.outerWidth = viewport;
        },
      }
      : {}),
  } as never);
  // A throw inside boot() leaves an error page that still carries the banner, and half the
  // assertions below would pass for the wrong reason.
  expect(errors).toEqual([]);
  const doc = dom.window.document;
  const app = doc.getElementById('app');
  return {
    dom,
    app,
    text: (app?.textContent || '').replace(/\s+/g, ' ').trim(),
    all: (sel: string) => Array.from(doc.querySelectorAll(sel)),
  };
}

/**
 * The chart on a small screen (Ali, 2026-11-29: "There should never be horizontal scrolling").
 *
 * The timeline used to be drawn at a fixed 920 units and stretched to its card with
 * `width: 100%`, which on a 328px phone is a scale of 0.36 and a label about four and a half
 * pixels tall. A 520px floor kept it readable and put a scrollbar under it instead. Now the
 * chart is drawn at the width it will occupy, the scale is 1, and the words stay the same size.
 */
describe('the timeline is drawn at the width it has', () => {
  it('uses the full 920 units when there is room for them', () => {
    const wide = boot(shiftCoverage, '', 1280);
    // The WIDTH is what this is about; the height follows from how many lanes there are.
    expect((wide.all('.chart svg')[0].getAttribute('viewBox') || '').split(' ').slice(0, 3))
      .toEqual(['0', '0', '920']);
  });

  it('draws itself narrower than a phone rather than overflowing it', () => {
    const phone = boot(shiftCoverage, '', 390);
    const vb = (phone.all('.chart svg')[0].getAttribute('viewBox') || '').split(' ');
    /*
     * 390 less the sides `main` and `.chart` declare. Asserted as a RANGE and not a constant,
     * because the exact number is derived from paddings in the stylesheet and pinning it here
     * would make this test fail every time one of them is tuned by a pixel. What matters is
     * that it is near the viewport and nowhere near 920.
     */
    expect(Number(vb[2])).toBeGreaterThan(260);
    expect(Number(vb[2])).toBeLessThan(390);
  });

  it('keeps every word of a lane, on three lines instead of one', () => {
    /*
     * The first attempt shortened the text to fit one line, which cut "8:30 AM to 2:30 PM" down
     * to "8:30 AM to" and took the "of" out of "35 minutes of 30 minutes". Those are the facts
     * the lane exists to state, so the lines multiply and the facts do not.
     */
    const phone = boot(shiftCoverage, '', 390);
    const labels = phone.all('.lane-label').map((n) => n.textContent || '');
    expect(labels.some((l) => /8:30 AM to 2:30 PM/.test(l))).toBe(true);
    expect(phone.all('.lane-note').some((n) => / of /.test(n.textContent || ''))).toBe(true);
    // Stacked, which on an SVG text means tspans carrying their own x and a dy.
    expect(phone.all('.lane-label .lane-sub[dy]').length).toBeGreaterThan(0);
    // And one label element per lane, because a lane is matched to its label by position.
    expect(phone.all('.lane-label').length).toBe(phone.all('.chart svg .lane').length);
  });

  it('keeps the wide chart on ONE line, which is the layout it was tuned for', () => {
    const wide = boot(shiftCoverage, '', 1280);
    expect(wide.all('.lane-label .lane-sub[dy]').length).toBe(0);
  });
});

describe('the home screen becomes an analysis', () => {
  const home = boot(shiftCoverage);

  it('draws the timeline, one lane per work item', () => {
    const lanes = home.all('.chart svg .lane');
    expect(lanes.length).toBe(3);
    expect(home.text).toContain('Work in progress, item by item');
  });

  it('marks now from the spec, never from the clock', () => {
    // 13:30Z is the latest event in the fixture. A wall-clock read would put this line somewhere
    // else every day and the demo would stop being reproducible.
    const now = home.all('.nowline text')[0];
    expect(now).toBeDefined();
    expect(now.textContent).toContain('1:30 PM');
  });

  it('gives a lane its name, its span in words, and what it amounts to', () => {
    /*
     * Three facts on one line, which is what a reader needs beside a bar and what they would
     * otherwise have to open the record to find. The label used to be the whole composed title
     * ("North · open") squeezed into a gutter: the name and the state in the same breath, the
     * span nowhere, and the gutter either ate the chart or ate the name.
     */
    const labels = home.all('.lane-label').map((n) => n.textContent);
    expect(labels.some((l) => (l || '').startsWith('North'))).toBe(true);
    // The span, in clock terms, from the two fields the bar is drawn between.
    expect(labels.some((l) => /8:30 AM to 2:30 PM/.test(l || ''))).toBe(true);
    expect(labels).not.toContain('g1');

    // And what the lane amounts to, at the right end of the same line: the row's own status,
    // then its measured value against its target.
    const notes = home.all('.lane-note').map((n) => n.textContent);
    expect(notes.some((n) => /open/i.test(n || ''))).toBe(true);
    expect(notes.some((n) => / of /.test(n || ''))).toBe(true);
  });

  it('splits the funnel BY work item once each one is still a funnel', () => {
    /*
     * One funnel over every offer says the system loses people between texted and accepted. A
     * funnel per shift says WHICH shift is losing them, which is the thing a person can act on.
     * That is the form the reference console uses, and it is what this draws as soon as the
     * groups are big enough to mean anything.
     */
    const offers = (id: string, gap: string, response: string) => ({ id, gap, response });
    const grouped = {
      ...shiftCoverage,
      entities: {
        ...(shiftCoverage.entities as Record<string, unknown>),
        offer: {
          ...((shiftCoverage.entities as Record<string, Record<string, unknown>>).offer),
          rows: [
            offers('a1', 'g1', 'sent'), offers('a2', 'g1', 'sent'), offers('a3', 'g1', 'replied'),
            offers('a4', 'g1', 'accepted'),
            offers('b1', 'g2', 'sent'), offers('b2', 'g2', 'sent'), offers('b3', 'g2', 'replied'),
          ],
        },
      },
    };
    const page = boot(grouped);
    const groups = page.all('.fgroup');
    expect(groups.length).toBe(2);
    // Each group names its own work item and carries its own computed sentence.
    expect(groups[0].textContent).toContain('North');
    /*
     * "1 of 2", not "1 of 4": the sentence counts from the WIDEST stage, which is what a funnel
     * narrows from. Four offers on this shift sit two at sent, one at replied, one accepted, so
     * two is the most that stood at any one stage and one of them got through.
     */
    expect(page.text).toContain('1 of 2 reached accepted.');
    expect(page.text).toContain('0 of 2 reached accepted.');
  });

  it('keeps ONE funnel when splitting it would leave a row of empties', () => {
    // The other direction, and the reason the floor is the rules' own MIN_BAR_ROWS: three offers
    // across three shifts is one bar and two blanks per group, which says less than the single
    // funnel it replaced.
    const page = boot(shiftCoverage);
    expect(page.all('.fgroup').length).toBe(0);
    expect(page.text).toContain('1 of 3 reached accepted.');
  });

  /*
   * THREE GUARDS THAT HAD NO TEST AT ALL.
   *
   * Found by preparing a mutation pass and checking, before running it, which of the twelve
   * new guards any suite would catch. These three would have survived any mutation: nothing
   * in the repo asserted the reason line, the axis step, or the tile's tone edge. A guard no
   * test watches is a guard that will be refactored away without a sound.
   */
  it('says when the sample is set, on every screen and not just the home one', () => {
    /*
     * A visual audit found three screens - the roster, the rules and a plain list - with no
     * time anywhere on them. The clock was a pill on the home screen only, so a reader who
     * opened one of those had no way to tell when "now" was, while the banner beside it was
     * busy telling them not to assume anything.
     */
    for (const screen of ['', 'gaps', 'who', 'rules']) {
      const page = boot(shiftCoverage, screen);
      const strip = page.all('.demo-strip')[0]?.textContent || '';
      expect({ screen: screen || '(home)', saysWhen: /as of /.test(strip) })
        .toEqual({ screen: screen || '(home)', saysWhen: true });
    }
  });

  it('gives every action in the trace its reason', () => {
    /*
     * The fixture needs a feed BLOCK, and that absence is why this guard had no test: every
     * fixture home screen declares tiles and a list, none declares activity, so the trace the
     * engine builds from the events was never rendered by any suite. The block is what puts it
     * on the page; the entity behind it is only the fallback for a spec with no events.
     */
    const withFeed = {
      ...shiftCoverage,
      screens: {
        ...(shiftCoverage.screens as Record<string, unknown>),
        today: {
          type: 'home', title: 'Good morning', entity: 'gap',
          blocks: [{ type: 'feed', title: 'Latest activity', feed: 'activity', limit: 5 }],
        },
        activity: { type: 'feed', entity: 'gap', time: 'opens_at', text: 'site' },
      },
    };
    const page = boot(withFeed);
    const trace = page.all('.feed.trace li');
    // The line that turns a log into an explanation: what happened, then why it happened.
    expect(trace.length).toBeGreaterThan(1);
    for (const li of trace) {
      const why = li.querySelector('.why');
      expect({ action: (li.querySelector('b')?.textContent || '').slice(0, 30), hasWhy: !!why })
        .toEqual({ action: (li.querySelector('b')?.textContent || '').slice(0, 30), hasWhy: true });
    }
  });

  it('puts the axis on times a person would say out loud', () => {
    /*
     * Four even divisions of the span gave labels like "8:47 AM", which a reader has to decode
     * before the axis is usable at all. The step is chosen from a list of round intervals, so
     * every label lands on a sayable minute.
     */
    const labels = home.all('.tick text').map((t) => (t.textContent || '').trim());
    expect(labels.length).toBeGreaterThan(1);
    for (const l of labels) {
      const m = /(\d{1,2}):(\d{2})/.exec(l);
      expect({ label: l, round: !m || [0, 5, 10, 15, 20, 30, 45].includes(Number(m[2])) })
        .toEqual({ label: l, round: true });
    }
  });

  it('gives a COUNTED tile its tone edge, not only the measured ones', () => {
    /*
     * My first version of this asked whether any tile anywhere carried a tone, and a mutation
     * that stripped the tone from every counted tile survived it: the measured tiles set their
     * own tone from the target, so the selector still matched and the test still passed. A test
     * that cannot fail for the thing it names is not a test.
     */
    const counted = home.all('.tiles .tile:not(.measured)');
    expect(counted.length).toBeGreaterThan(0);
    expect(counted.some((t) => /t-(att|ok)/.test(t.className))).toBe(true);
  });

  it('colours a lane bar by the work item\'s own state', () => {
    /*
     * Survived a mutation that removed the tone entirely, because the only thing asserting it
     * was the visual audit script rather than a test. Three shifts in three states must not be
     * three identical bars, and the tone comes from the spec's `tones` so the bar and the pill
     * in the table can never disagree.
     */
    const lanes = home.all('.chart svg .lane');
    expect(lanes.length).toBeGreaterThanOrEqual(2);
    const toned = lanes.filter((l) => /\b(ok|att)\b/.test(l.getAttribute('class') || ''));
    expect(toned.length).toBeGreaterThan(0);
    // Both states present in the fixture reach the chart, so this is about the mapping and not
    // about one lucky lane.
    const classes = lanes.map((l) => l.getAttribute('class') || '').join(' ');
    expect(/\batt\b/.test(classes) && /\bok\b/.test(classes)).toBe(true);
  });

  it('flags a time the work is measured against, when the row carries one', () => {
    /*
     * Survived a mutation that deleted the markers outright, because NO fixture had a third
     * time field: the two that exist are the span the bar is drawn between, so the path was
     * never rendered. A guard whose only route is unreachable in every fixture is untested by
     * construction.
     */
    const gap = (shiftCoverage.entities as Record<string, {
      fields: Array<Record<string, unknown>>; rows: Array<Record<string, unknown>>;
    }>).gap;
    const withDeadline = {
      ...shiftCoverage,
      entities: {
        ...(shiftCoverage.entities as Record<string, unknown>),
        gap: {
          ...gap,
          fields: [...gap.fields, { key: 'paged_at', label: 'Paged at', type: 'time' }],
          rows: gap.rows.map((r, i) => ({ ...r, paged_at: `${9 + i}:15 AM` })),
        },
      },
    };
    const page = boot(withDeadline);
    const flags = page.all('.flag');
    expect(flags.length).toBeGreaterThan(0);
    // Named by the field's own label, because an unlabelled tick is a question rather than a fact.
    expect(page.all('.flag text').some((t) => /Paged at/.test(t.textContent || ''))).toBe(true);
    // And the legend says what the shape means.
    expect(page.all('.legend')[0]?.textContent || '').toMatch(/measured against/);
  });

  it('quotes a long draft on a decision card instead of listing it as a fact', () => {
    /*
     * Survived a mutation that sent long values back to the definition list, because no fixture
     * queue screen declared facts at all. The draft is the one thing a person reads before
     * deciding, and as the right half of a two-column row it wrapped six lines against its own
     * label.
     */
    const long = 'Good morning. North needs cover today from 8:30 AM to 2:30 PM. Please reply '
      + 'with availability and your rate, and we will confirm the assignment separately.';
    const gap = (shiftCoverage.entities as Record<string, {
      fields: Array<Record<string, unknown>>; rows: Array<Record<string, unknown>>;
    }>).gap;
    const withDraft = {
      ...shiftCoverage,
      entities: {
        ...(shiftCoverage.entities as Record<string, unknown>),
        gap: {
          ...gap,
          fields: [...gap.fields, { key: 'draft', label: 'Draft to review', type: 'text' }],
          rows: gap.rows.map((r) => ({ ...r, draft: long })),
        },
      },
      screens: {
        ...(shiftCoverage.screens as Record<string, unknown>),
        decide: {
          type: 'queue', entity: 'gap', title: 'Needs your decision',
          pending: { state: 'open' }, card_title: '{site}', facts: ['fill_minutes', 'draft'],
          actions: [{ label: 'Approve cover', tone: 'primary', set: { state: 'filled' } }],
        },
      },
    };
    const page = boot(withDraft, 'decide');
    expect(page.all('.qcard').length).toBeGreaterThan(0);
    const quote = page.all('.qcard .quote blockquote')[0];
    expect(quote).toBeDefined();
    expect((quote.textContent || '').length).toBeGreaterThan(120);
    /*
     * The short fact STAYS in the list; only the long one is lifted out. Asserted by count
     * rather than by label text: this fixture gives its fields no labels, so the `dt` renders
     * empty and a text assertion would be checking the fixture rather than the split.
     */
    const card = page.all('.qcard')[0];
    expect(card.querySelectorAll('.facts dt').length).toBe(1);
    expect(card.querySelectorAll('.quote blockquote').length).toBe(1);
  });

  describe('the waiting period inside a piece of work', () => {
    /*
     * Solid while it ran, dashed once it is past. The dash is the whole point: a promise with
     * its deadline still ahead is not the same fact as one already missed, and one solid line
     * says they are.
     */
    const gap = (shiftCoverage.entities as Record<string, {
      fields: Array<Record<string, unknown>>; rows: Array<Record<string, unknown>>;
    }>).gap;
    const withWindow = (due: string) => ({
      ...shiftCoverage,
      entities: {
        ...(shiftCoverage.entities as Record<string, unknown>),
        gap: {
          ...gap,
          window: { from: 'opens_at', to: 'replies_due', label: 'replies due' },
          fields: [...gap.fields, { key: 'replies_due', label: 'Replies due', type: 'datetime' }],
          rows: gap.rows.map((r) => ({ ...r, replies_due: due })),
        },
      },
    });

    it('draws it, and names it in the legend', () => {
      const page = boot(withWindow('2026-11-25T09:30:00Z'));
      expect(page.all('.win line').length).toBeGreaterThan(0);
      expect(page.all('.legend')[0]?.textContent || '').toMatch(/window a reply was expected in/);
    });

    it('labels a window that is still open, with its time, and leaves a closed one bare', () => {
      /*
       * The reference's rule, and the reason for it: a closed window needs no deadline printed
       * beside it, because the bar and the marks already say whether the work met it. Labelling
       * all three lanes puts a time on two rows to tell the reader something about one.
       */
      const open = boot(withWindow('2026-11-25T18:00:00Z'));
      const label = open.all('.win text').map((t) => t.textContent || '').join(' ');
      expect(label).toMatch(/replies due/i);
      expect(label).toMatch(/6:00 PM/);

      const closed = boot(withWindow('2026-11-25T09:30:00Z'));
      expect(closed.all('.win text').length).toBe(0);
    });

    it('dashes the part that is still ahead of now, and not the part that is past', () => {
      // `now` in this fixture is 1:30 PM. A window closing at 9:30 AM is entirely behind it and
      // must be solid; one closing at 6:00 PM has a tail the system is still waiting on.
      const past = boot(withWindow('2026-11-25T09:30:00Z'));
      expect(past.all('.win .rest').length).toBe(0);
      const ahead = boot(withWindow('2026-11-25T18:00:00Z'));
      expect(ahead.all('.win .rest').length).toBeGreaterThan(0);
    });

    it('draws nothing at all for a spec that declares no window', () => {
      // Every demo published before this existed must render exactly as it did.
      expect(home.all('.win').length).toBe(0);
      expect(home.all('.legend')[0]?.textContent || '').not.toMatch(/window a reply/);
    });
  });

  it('draws the glyphs the reference asks for, and names them in a legend', () => {
    /*
     * Four shapes carry meaning and none is self-explanatory: a circle, a filled circle, a
     * ringed circle, and a number inside one. A viewer who has to guess reads the chart as
     * decoration, so the legend is built from what was DRAWN and can never describe a mark that
     * is not on the page.
     */
    expect(home.all('.mk.human circle').length).toBeGreaterThan(0);
    expect(home.all('.mk.bad circle').length).toBeGreaterThan(0);
    const legend = (home.all('.legend')[0]?.textContent || '');
    expect(legend).toContain('agent actions');
    expect(legend).toContain('a person');
    expect(legend).toContain('failed');
  });

  it('says nothing in the legend about a glyph it did not draw', () => {
    // The other direction. A fixture with no human step and no failure must not be told about
    // either, or the legend is a list of what the engine can do rather than what it did.
    const plain = {
      ...shiftCoverage,
      events: shiftCoverage.events
        .filter((e) => e.actor.type !== 'human')
        .map((e) => ({ ...e, status: 'succeeded' as const })),
    };
    const legend = (boot(plain).all('.legend')[0]?.textContent || '');
    expect(legend).toContain('agent actions');
    expect(legend).not.toContain('a person');
    expect(legend).not.toContain('failed');
  });

  it('counts the statuses into tiles', () => {
    // Read structurally rather than from textContent: the markup puts the number and the label in
    // adjacent elements with no whitespace between them, so a string assertion was matching
    // "2OpenGaps" and failing for a reason that had nothing to do with the count.
    const tiles = home.all('.tiles .tile').map((t) => ({
      n: (t.querySelector('.n')?.textContent || '').trim(),
      label: (t.querySelector('strong')?.textContent || '').trim(),
    }));
    expect(tiles).toEqual(expect.arrayContaining([
      { n: '2', label: 'Open' },
      { n: '1', label: 'Filled' },
    ]));
  });

  it('shows what is waiting on a person, with the entity\'s own action', () => {
    expect(home.text).toContain('Needs your decision');
    const buttons = home.all('.dcard button').map((b) => b.textContent);
    expect(buttons).toContain('Approve cover');
  });

  it('shows the funnel with a takeaway computed from the rows', () => {
    expect(home.text).toContain('1 of 3 reached accepted.');
  });
});

describe('a list screen keeps its table and adds what the table cannot show', () => {
  const people = boot(shiftCoverage, 'people');

  it('still renders the table', () => {
    expect(people.all('table').length).toBeGreaterThan(0);
    expect(people.text).toContain('Avery Stone');
  });

  it('compares the shared number as bars, labelled with the value', () => {
    const vals = people.all('.bars .brow .val').map((n) => (n.textContent || '').trim());
    expect(vals).toEqual(['41 h', '38 h', '36 h', '22 h']);
  });

  it('does NOT put the path of steps on a screen the events are not about', () => {
    // The events carry a work_id naming gaps, so "how the work went" on the people screen was a
    // true picture of the wrong thing.
    expect(people.text).not.toContain('How the work actually went');
  });

  it('does put it on the screen the events ARE about, with the wait between steps', () => {
    const gaps = boot(shiftCoverage, 'gaps');
    expect(gaps.text).toContain('How the work actually went');
    expect(gaps.text).toContain('18 min');
  });

  it('names the subject on a measured tile, whole, instead of cutting the title mid-clock', () => {
    /*
     * A tile is a number and ONE line of context. A composed title is longer than that line, and
     * clipping it produced "Target: 30 min · Mosswick Dental · 8:30…", which reads as a
     * rendering fault rather than as a shortened name. The first segment of a composed title is
     * the thing itself, so the tile names it whole.
     */
    const tiles = boot(shiftCoverage).all('.tile.measured');
    expect(tiles.length).toBeGreaterThan(0);
    for (const t of tiles) {
      const sub = (t.querySelectorAll('span span')[0]?.textContent || '').trim();
      expect({ sub, truncated: sub.endsWith('…') }).toEqual({ sub, truncated: false });
      expect(sub).toContain('Target:');
      // The subject, not the whole composed title: no separator survives into the tile.
      expect(sub.split(' · ').length).toBe(2);
    }
  });

  it('escapes a name once, not twice', () => {
    // `clip` escapes what it returns and two callers escaped it again, so a work item named
    // "Smith & Co" would have read "Smith &amp; Co" on the page.
    const amp = {
      ...shiftCoverage,
      entities: {
        ...(shiftCoverage.entities as Record<string, Record<string, unknown>>),
        gap: {
          ...((shiftCoverage.entities as Record<string, Record<string, unknown>>).gap),
          rows: ((shiftCoverage.entities as Record<string, { rows: Array<Record<string, unknown>> }>)
            .gap.rows).map((r) => ({ ...r, site: 'Smith & Co' })),
        },
      },
    };
    const page = boot(amp, 'gaps');
    expect(page.text).toContain('Smith & Co');
    expect(page.text).not.toContain('&amp;');
  });

  it('puts the marks on the lane even when the spec spells the work id differently', () => {
    /*
     * Found on the live demo, after a deploy, by counting marks on a page that looked finished.
     *
     * A generated spec writes the work as `<table>-<row id>` ("gap-lark") while the row itself
     * is `lark`. When the lanes come from the ROWS their ids are row ids, so matching the two as
     * strings found nothing: three lanes drawn, every one of the twenty-three marks missing, no
     * error anywhere. The chart was of empty bars and read as a finished picture.
     *
     * Both spellings are reduced to the row they name before they are compared.
     */
    const prefixed = {
      ...shiftCoverage,
      events: shiftCoverage.events.map((e) => ({ ...e, work_id: `gap-${e.work_id}` })),
    };
    const home = boot(prefixed);
    expect(home.all('.chart svg .lane').length).toBeGreaterThanOrEqual(2);
    expect(home.all('.chart svg .mk').length).toBeGreaterThan(0);
    // The control: the same spec spelled plainly draws the same number of marks, so this is
    // about the spelling and not about the fixture.
    expect(home.all('.chart svg .mk').length).toBe(boot(shiftCoverage).all('.chart svg .mk').length);
  });

  it('names each path by the work it is about, not by its id', () => {
    /*
     * The picture answers one question: which piece of work went wrong, and where did the time
     * go. A column of "g101, g102, g103" down its left edge answers none of it. The timeline
     * beside it had always looked the row up; this printed the raw id, so the same work was
     * named two different ways on one screen.
     */
    const gaps = boot(shiftCoverage, 'gaps');
    const keys = gaps.all('.steps-key').map((n) => n.textContent);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      expect({ key: k, isARawId: /^g\d+$/.test(String(k)) }).toEqual({ key: k, isARawId: false });
    }
    // And it is the row's own title, which is what the lane beside it says.
    expect(keys.some((k) => String(k).length > 3)).toBe(true);
  });
});

describe('the roster is built from the events', () => {
  const who = boot(shiftCoverage, 'who');

  it('never claims there are no agents when the log names them', () => {
    // Guard 4. This screen used to print exactly that sentence over its own activity log.
    expect(who.text).not.toContain('The plan names no agents.');
    expect(who.text).toContain('First Agent');
    expect(who.text).toContain('Dana Reyes');
  });

  it('shows actions by autonomy tier when more than one tier was used', () => {
    expect(who.all('.tierbar .seg').length).toBeGreaterThanOrEqual(2);
  });
});

describe('what the rules refuse, the engine does not draw', () => {
  it('a thin spec renders with no charts at all', () => {
    const thin = boot(thinSpec);
    expect(thin.all('.chart').length).toBe(0);
    // And it is still a page, not a blank one.
    expect(thin.text).toContain('Start');
  });

  it('a spec with no narrowing child draws no funnel', () => {
    const docs = boot(documentReview);
    expect(docs.text).not.toContain('by stage');
  });

  it('a spec with no target draws no target bar on its list', () => {
    const deals = boot(maintenanceQueue, 'crews');
    expect(deals.all('.vbar').length).toBe(0);
  });
});

describe('caps are visible, not silent', () => {
  const wide = boot(overCapSpec);

  it('draws no more lanes than the cap allows', () => {
    expect(wide.all('.chart svg .lane').length).toBe(8);
  });

  it('says how many of how many it is showing', () => {
    expect(wide.text).toContain('Showing 8 of 30');
  });

  it('caps the headline tiles too', () => {
    expect(wide.all('.tiles .tile').length).toBe(6);
  });
});

describe('the visuals never take the page down with them', () => {
  it('renders a page when the data the rules read is malformed', () => {
    /*
     * The tables are the part that already worked; the rules are the part that is new. A spec
     * whose entities are not what the contract says must still produce a readable demo, with the
     * visuals absent rather than the page blank.
     */
    const broken = { ...shiftCoverage, entities: { gap: 'not an entity at all' } } as unknown;
    const page = boot(broken);
    expect(page.text).toContain('Good morning');

    // The ENTITY-derived visuals go, because their data is the part that is broken.
    expect(page.all('.bars .brow').length).toBe(0);
    expect(page.text).not.toContain('by stage');

    /*
     * The timeline STAYS, and that is correct rather than a leak. Its lanes come from the events,
     * which this spec still carries intact, so refusing to draw it would be discarding good data
     * because unrelated data was bad. An earlier version of this test asserted zero lanes and was
     * wrong about which half was broken.
     */
    expect(page.all('.chart svg .lane').length).toBe(3);
  });

  it('still carries the simulated banner on every one of these pages', () => {
    for (const spec of [shiftCoverage, thinSpec, overCapSpec]) {
      expect(boot(spec).text).toContain('Simulated, not live');
    }
  });
});
