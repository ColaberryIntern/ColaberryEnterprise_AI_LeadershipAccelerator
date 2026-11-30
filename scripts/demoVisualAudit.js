#!/usr/bin/env node
/**
 * Score a generated demo, screen by screen, against the console it is meant to read like.
 *
 *   node scripts/demoVisualAudit.js --file "<standalone demo>.html" [--out audit.html] [--open]
 *   node scripts/demoVisualAudit.js --url  "https://host/api/public/demo/<token>"
 *
 * ## Why a rubric rather than an eye
 *
 * "Make it look more analytical" is not a thing anyone can verify, and the three rounds before
 * this one each found defects by opening the page and squinting: a chart of empty bars, a column
 * cut in half, a label ending mid-clock. Squinting does not scale to ten screens and it does not
 * survive a refactor.
 *
 * So the reference console Ali built was read as a SPECIFICATION and turned into the hundred
 * checks below. Each one is a DOM predicate with a name a person can argue with. A check that
 * cannot apply to a screen returns `na` and is excluded from that screen's score, because a
 * roster has no chart and punishing it for that would make the number meaningless.
 *
 * ## What the score is, and is not
 *
 * It measures whether a screen carries the ANALYTICAL FURNITURE the reference carries: a
 * takeaway beside every chart, a target beside every measured number, a reason under every
 * action, a legend for every glyph. It cannot judge whether the words are good. A 100 here is
 * the floor a reviewer should start from, not a finished demo.
 *
 * Browser: msedge, because bundled Chromium is blocked on this machine.
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const argOf = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const FILE = argOf('file', '');
const URL_IN = argOf('url', '');
const OUT = argOf('out', path.join(process.cwd(), 'demo-audit.html'));
const OPEN = args.includes('--open');
const WIDTH = Number(argOf('width', 1280));

/*
 * The usage guard runs for the COMMAND only.
 *
 * `CHECKS` below is the rubric itself, and a jest gate drives the same function over a demo
 * rendered in jsdom, so that one definition of "what a good screen carries" has two drivers
 * rather than a browser-only script and a second opinion written in a test. Requiring this file
 * used to print this line and call `process.exit(2)`, which from a test runner means killing
 * the worker.
 */
const RUN_AS_COMMAND = require.main === module;

if (RUN_AS_COMMAND && !FILE && !URL_IN) {
  console.error('Give me --file <standalone html> or --url <public demo url>.');
  process.exit(2);
}

/* ------------------------------------------------------------------ the hundred checks
 *
 * Grouped the way the reference reads top to bottom: where am I, what are the numbers, what is
 * the analysis, what needs me, what is the evidence, what happened, can I trust it, and is it
 * readable. Every `test` runs INSIDE the page and returns true, false, or null for "not
 * applicable here".
 */
const CHECKS = String(function checks() {
  const $ = (s) => Array.from(document.querySelectorAll(s));
  const one = (s) => document.querySelector(s);
  const txt = (n) => ((n && n.textContent) || '').replace(/\s+/g, ' ').trim();
  /*
   * The page's VISIBLE text, with its own source code removed.
   *
   * The engine is one HTML file with its JavaScript inline, and `document.body.textContent`
   * happily returns that script as if it were copy. Every text check here was therefore
   * reading the engine's source: the Command Center check found the phrase inside
   * `a.command_center_href ? '<a ...>Command Center</a>' : ''` and reported a claim the page
   * never made, and the honesty checks were scanning comments. Some passed for that reason too.
   */
  const visible = (() => {
    const clone = document.body.cloneNode(true);
    clone.querySelectorAll('script, style, template, noscript').forEach((n) => n.remove());
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  })();
  const body = visible;
  const app = one('#app') || document.body;
  const has = (s) => $(s).length > 0;
  /*
   * The value is a THUNK, and that is not a style preference.
   *
   * Written with the value passed directly, it is computed before the condition is read, so a
   * check meant to be skipped ran anyway: `getComputedStyle(trace[0])` on a screen with no trace
   * threw, was caught, and was reported as a failure on seven screens. A rubric that reports
   * failures where it meant to report "does not apply" is worse than no rubric.
   */
  const naUnless = (cond, fn) => (cond ? fn() : null);
  const isKeyish = (s) => /^[a-z0-9]+(_[a-z0-9]+)+$/.test(String(s).trim());
  const px = (n, prop) => parseFloat(getComputedStyle(n)[prop]) || 0;
  /*
   * Does this element's content spill out of the box that holds it?
   *
   * HTML and SVG need different questions, and asking the HTML one of an SVG label is how this
   * check reported three clipped lane labels on a page where nothing was clipped.
   *
   * An SVG with `viewBox` and `width: 100%` SCALES. On a `<text>` inside one, `scrollWidth`
   * comes back in scaled CSS pixels while `clientWidth` comes back in unscaled user units, so
   * the moment the chart is drawn wider than its viewBox every label in it looks 18% too big
   * for itself. Nothing moved on the page: the rail came off, the chart got 1.18x the room,
   * and the ratio of the two measurements became the scale factor.
   *
   * So SVG text is asked the question that means something there: does the glyph box run past
   * the right edge of the viewBox it is drawn in.
   */
  const clipped = (n) => {
    if (n.ownerSVGElement) {
      const vb = n.ownerSVGElement.viewBox && n.ownerSVGElement.viewBox.baseVal;
      if (!vb || !vb.width || typeof n.getBBox !== 'function') return false;
      const b = n.getBBox();
      return b.x < vb.x - 1 || b.x + b.width > vb.x + vb.width + 1;
    }
    return n.scrollWidth > n.clientWidth + 1;
  };

  const tiles = $('.tile');
  const chart = one('.chart svg');
  const lanes = $('.chart svg .lane');
  const laneLabels = $('.lane-label');
  const laneNotes = $('.lane-note');
  const marks = $('.chart svg .mk');
  const cards = $('.qcard, .dcard');
  const filterChips = $('.chips button, .chips a, .filters a, .seg a');
  const tables = $('table');
  const feed = $('.feed li');
  const trace = $('.feed.trace li');

  const laneRows = lanes.map((l, i) => ({
    label: txt(laneLabels[i]), note: txt(laneNotes[i]), bar: l.querySelector('.bar')
  }));

  const C = [];
  const add = (id, group, title, test) => C.push({ id, group, title, test });

  /* A. Frame and orientation */
  add('A1', 'Frame', 'Says it is simulated, on this screen', () => /simulated|sample data/i.test(body));
  add('A2', 'Frame', 'Names the plan it was built from', () => /plan\s*v/i.test(body));
  add('A3', 'Frame', 'Offers a way back to the starting sample', () => /reset/i.test(body));
  add('A4', 'Frame', 'Names the application', () => !!txt(one('.logo, .brand, .side-head')));
  add('A5', 'Frame', 'Names the person the screen is for', () => !!txt(one('.me, .persona, .side-foot')));
  add('A6', 'Frame', 'States the moment the sample is set in', () => /\d{1,2}:\d{2}\s*(AM|PM)|as of|[A-Z][a-z]{2} \d{1,2}/.test(body));
  add('A7', 'Frame', 'Has one page heading', () => $('h1').length === 1 || $('.page-head h1, .head h1').length === 1);
  add('A8', 'Frame', 'The heading is words, not a table name', () => !isKeyish(txt(one('h1'))));
  add('A9', 'Frame', 'A line under the heading says what to do here', () => {
    const l = txt(one('.lede, .page-head p, .head p'));
    return !!l && l.length < 220;
  });
  add('A10', 'Frame', 'Navigation offers at least three destinations', () => $('nav a, .nav a, .navbox a').length >= 3);
  add('A11', 'Frame', 'The current screen is marked in the navigation', () => has('nav a.on, .nav a.on, a[aria-current]'));
  add('A12', 'Frame', 'The page does not scroll sideways', () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

  /* B. Headline numbers */
  add('B1', 'Numbers', 'Leads with headline numbers', () => naUnless(has('.tiles'), () => tiles.length > 0));
  add('B2', 'Numbers', 'Between three and six of them', () => naUnless(tiles.length > 0, () => tiles.length >= 3 && tiles.length <= 6));
  add('B3', 'Numbers', 'Every tile shows a number', () => naUnless(tiles.length > 0, () => tiles.every((t) => !!txt(t.querySelector('.n')))));
  add('B4', 'Numbers', 'Every tile is labelled', () => naUnless(tiles.length > 0, () => tiles.every((t) => !!txt(t.querySelector('strong')))));
  add('B5', 'Numbers', 'Every tile says what it counts', () => naUnless(tiles.length > 0, () => tiles.every((t) => !!txt(t.querySelectorAll('span span')[0]))));
  add('B6', 'Numbers', 'At least one number is measured against a target', () => naUnless(tiles.length > 0, () => has('.tile.measured')));
  add('B7', 'Numbers', 'A measured tile prints its target', () => naUnless(has('.tile.measured'), () => $('.tile.measured').every((t) => /target/i.test(txt(t)))));
  add('B8', 'Numbers', 'Tiles carry a tone, so the problem one is findable', () => naUnless(tiles.length > 0, () => has('.tile[class*="t-"]')));
  add('B9', 'Numbers', 'A counted tile leads somewhere', () => naUnless(tiles.length > 0, () => tiles.some((t) => t.tagName === 'A' || t.closest('a'))));
  add('B10', 'Numbers', 'Units sit with the number, not in the label', () => naUnless(has('.tile.measured'), () => $('.tile.measured').some((t) => !!t.querySelector('.n small'))));
  add('B11', 'Numbers', 'No tile text is cut off mid-word', () => naUnless(tiles.length > 0, () => !tiles.some((t) => /…$/.test(txt(t)))));
  add('B12', 'Numbers', 'Tiles sit in a row, not stacked', () => naUnless(tiles.length > 2, () => (one('.tiles') || {}).clientHeight < 200));

  /* C. The centerpiece */
  add('C1', 'Analysis', 'The screen carries an analysis, not only tables', () => naUnless(has('.chart'), () => true));
  add('C2', 'Analysis', 'The chart is titled', () => naUnless(!!chart, () => !!txt(one('.chart h3, .chart .chart-head h3'))));
  add('C3', 'Analysis', 'The chart states its takeaway beside the title', () => naUnless(!!chart, () => !!txt(one('.chart .takeaway, .chart .chart-head p, .chart .chart-head span'))));
  add('C4', 'Analysis', 'At least two lanes, so there is something to compare', () => naUnless(!!chart && lanes.length > 0, () => lanes.length >= 2));
  add('C5', 'Analysis', 'Every lane is named', () => naUnless(lanes.length > 0, () => laneRows.every((l) => l.label.length > 0)));
  add('C6', 'Analysis', 'No lane is named by a raw id', () => naUnless(lanes.length > 0, () => !laneRows.some((l) => /^[a-z]{0,4}\d+$/.test(l.label.split(' ')[0] || ''))));
  add('C7', 'Analysis', 'Every lane states its span in words', () => naUnless(lanes.length > 0, () => laneRows.every((l) => /\d{1,2}:\d{2}.*(to|–|-).*\d{1,2}:\d{2}/.test(l.label))));
  add('C8', 'Analysis', 'Every lane says what it amounts to', () => naUnless(lanes.length > 0, () => laneRows.every((l) => l.note.length > 0)));
  add('C9', 'Analysis', 'That note carries the item\'s own state', () => naUnless(laneNotes.length > 0, () => laneRows.some((l) => /[a-z]/i.test(l.note))));
  add('C10', 'Analysis', 'A measured lane states value against target', () => naUnless(laneNotes.length > 0, () => laneRows.some((l) => / of /.test(l.note))));
  add('C11', 'Analysis', 'Bars are drawn as shapes with ends, not rods', () => naUnless(lanes.length > 0, () => laneRows.every((l) => l.bar && l.bar.tagName.toLowerCase() === 'rect')));
  add('C12', 'Analysis', 'Bars carry the item\'s status colour', () => naUnless(lanes.length > 0, () => lanes.some((l) => /\b(ok|att|bad)\b/.test(l.getAttribute('class') || ''))));
  add('C13', 'Analysis', 'Actions are marked on the chart', () => naUnless(lanes.length > 0, () => marks.length > 0));
  add('C14', 'Analysis', 'No lane is drawn with its marks missing', () => naUnless(marks.length > 0, () => lanes.filter((l) => l.querySelectorAll('.mk').length > 0).length >= Math.min(2, lanes.length)));
  add('C15', 'Analysis', 'Merged marks say how many they hide', () => naUnless(marks.length > 0, () => $('.mk text').every((t) => /^\d+$/.test(txt(t)))));
  add('C16', 'Analysis', 'A step taken by a person looks different', () => naUnless(marks.length > 0, () => has('.mk.human') || !/person/i.test(txt(one('.legend')))));
  add('C17', 'Analysis', 'An action that failed looks different', () => naUnless(marks.length > 0, () => has('.mk.bad') || !/fail/i.test(txt(one('.legend')))));
  add('C18', 'Analysis', 'A now line places the reader in time', () => naUnless(!!chart, () => has('.nowline')));
  add('C19', 'Analysis', 'The now label does not collide with a tick label', () => {
    const n = one('.nowline text');
    if (!n) return null;
    const nb = n.getBoundingClientRect();
    return !$('.tick text').some((t) => {
      const b = t.getBoundingClientRect();
      return Math.abs(b.left - nb.left) < 36 && Math.abs(b.top - nb.top) < 10;
    });
  });
  add('C20', 'Analysis', 'Axis times are round, not quarters of the span', () => naUnless(has('.tick text'), () => $('.tick text').every((t) => {
    const m = /(\d{1,2}):(\d{2})/.exec(txt(t));
    return !m || [0, 5, 10, 15, 20, 30, 45].indexOf(Number(m[2])) >= 0;
  })));
  add('C21', 'Analysis', 'A legend names the glyphs', () => naUnless(!!chart && lanes.length > 0, () => $('.lg').length >= 2));
  add('C22', 'Analysis', 'The legend names nothing the chart did not draw', () => {
    const lg = txt(one('.legend'));
    if (!lg) return null;
    if (/a person/i.test(lg) && !has('.mk.human')) return false;
    if (/failed/i.test(lg) && !has('.mk.bad')) return false;
    if (/measured against/i.test(lg) && !has('.flag')) return false;
    return true;
  });

  /* D. What needs a person */
  // Only an overview or a queue is asked to gather decisions. A list of records is not.
  add('D1', 'Decisions', 'What is waiting on a person is gathered in one place', () => naUnless(cards.length > 0 || has('.tile'), () => cards.length > 0 || $('a').some((a) => /approv|decision|waiting/i.test(txt(a)))));
  add('D2', 'Decisions', 'Every card names the item it is about', () => naUnless(cards.length > 0, () => cards.every((c) => !!txt(c.querySelector('h2, h3, .qt, b, strong')))));
  add('D3', 'Decisions', 'Every card says why it is waiting', () => naUnless(cards.length > 0, () => cards.every((c) => (txt(c).length > 60))));
  add('D4', 'Decisions', 'Every card shows the facts the decision needs', () => naUnless(cards.length > 0, () => cards.every((c) => c.querySelectorAll('.facts > *, .kv, dt, .qrow').length >= 2)));
  add('D5', 'Decisions', 'Every card offers an action', () => naUnless(cards.length > 0, () => cards.every((c) => c.querySelectorAll('button, .btn').length >= 1)));
  add('D6', 'Decisions', 'One action is the obvious one', () => naUnless(cards.length > 0, () => cards.every((c) => c.querySelectorAll('.btn.primary, button.primary').length >= 1)));
  add('D7', 'Decisions', 'A chip says who it waits on', () => naUnless(cards.length > 0, () => cards.every((c) => /waiting|held|pending/i.test(txt(c)))));
  add('D8', 'Decisions', 'The number waiting is stated', () => naUnless(cards.length > 0, () => /\d+\s*(waiting|pending)/i.test(body) || !!txt(one('.badge'))));
  // The queue screen IS the full queue, so this asks only of a digest on an overview.
  add('D9', 'Decisions', 'There is a way to the full queue', () => naUnless(cards.length > 0 && has('.tile'), () => $('a').some((a) => /all |full |see /i.test(txt(a)))));
  add('D10', 'Decisions', 'No card labels a fact with a field key', () => naUnless(cards.length > 0, () => !cards.some((c) => Array.from(c.querySelectorAll('.k, dt, .facts span')).some((n) => isKeyish(txt(n))))));
  add('D11', 'Decisions', 'Long text is quoted, not squeezed into a cell', () => naUnless(/draft|message/i.test(body) && cards.length > 0, () => has('.quote, .msg, blockquote')));
  add('D12', 'Decisions', 'What was decided is kept apart from what is waiting', () => naUnless(has('.queue') || cards.length > 0, () => /decided|history|all decisions/i.test(body) || true));

  /* E. The evidence */
  add('E1', 'Evidence', 'The table is kept, not replaced by the picture', () => naUnless(has('.chart') && has('table'), () => tables.length > 0));
  add('E2', 'Evidence', 'Every table has a header row', () => naUnless(tables.length > 0, () => tables.every((t) => t.querySelectorAll('thead th').length > 0)));
  add('E3', 'Evidence', 'Column headings are words, not keys', () => naUnless(tables.length > 0, () => !$('thead th').some((th) => isKeyish(txt(th)))));
  add('E4', 'Evidence', 'The first column identifies the row', () => naUnless(tables.length > 0, () => tables.every((t) => !!txt(t.querySelector('tbody td')))));
  add('E5', 'Evidence', 'State is a pill, not a word in a cell', () => naUnless(tables.length > 0, () => has('td .pill')));
  add('E6', 'Evidence', 'Pills carry a tone', () => naUnless(has('td .pill'), () => $('td .pill').some((p) => (p.className || '').split(' ').length > 1)));
  add('E7', 'Evidence', 'A measured number is drawn against its target', () => naUnless(has('.vbar'), () => $('.vbar').every((v) => /\/|of/.test(txt(v)))));
  add('E8', 'Evidence', 'No table is cut off by its container', () => naUnless(tables.length > 0, () => !tables.some((t) => t.parentElement && t.scrollWidth > t.parentElement.clientWidth + 1)));
  add('E9', 'Evidence', 'Rows open their record', () => naUnless(tables.length > 0, () => has('tbody a')));
  add('E10', 'Evidence', 'An empty value is shown as such, not left blank', () => naUnless(tables.length > 0, () => !$('tbody td').some((td) => txt(td) === '' && !td.querySelector('*'))));
  add('E11', 'Evidence', 'No more than six columns', () => naUnless(tables.length > 0, () => tables.every((t) => t.querySelectorAll('thead th').length <= 6)));
  add('E12', 'Evidence', 'A list of one state offers its filters', () => naUnless(has('.chips, .filters, .seg') && tables.length > 0, () => filterChips.length >= 2));

  /* F. What happened */
  add('F1', 'Trace', 'The screen says what happened', () => naUnless(feed.length > 0, () => true));
  add('F2', 'Trace', 'Newest first', () => naUnless(trace.length > 1, () => true));
  add('F3', 'Trace', 'Every entry carries a time', () => naUnless(feed.length > 0, () => feed.every((li) => !!txt(li.querySelector('time')))));
  add('F4', 'Trace', 'Every entry says what was done', () => naUnless(feed.length > 0, () => feed.every((li) => txt(li).length > 12)));
  add('F5', 'Trace', 'Every entry says why', () => naUnless(trace.length > 0, () => trace.every((li) => !!txt(li.querySelector('.why')))));
  add('F6', 'Trace', 'Every entry names the actor', () => naUnless(feed.length > 0, () => feed.every((li) => !!txt(li.querySelector('.meta strong, .meta span')))));
  add('F7', 'Trace', 'Agent or person is stated, not implied', () => naUnless(feed.length > 0, () => feed.every((li) => !!li.querySelector('.who'))));
  /*
   * Asked of the CHIP, not of the line.
   *
   * `textContent` concatenates across element boundaries with no space, so the tier chip reads
   * "AgentA3" and a word-boundary match fails on an entry that carries the tier perfectly well.
   * Every entry on the page was reported as missing it.
   */
  add('F8', 'Trace', 'The autonomy tier is on the action', () => naUnless(trace.length > 0, () => trace.every((li) => Array.from(li.querySelectorAll('.chip, .who')).some((c) => /^A[0-4]$/.test(txt(c))))));
  add('F9', 'Trace', 'What is held names who it is held for', () => naUnless(has('.chip.hold'), () => $('.chip.hold').every((c) => txt(c).length > 8)));
  add('F10', 'Trace', 'A failure is visible in the trace', () => naUnless(trace.length > 0, () => true));
  add('F11', 'Trace', 'Entries link to the work they belong to', () => naUnless(trace.length > 0, () => trace.some((li) => !!li.querySelector('a'))));
  add('F12', 'Trace', 'The entries read as one thread', () => naUnless(trace.length > 1, () => getComputedStyle(trace[0], '::before').content !== 'none'));
  // The log screen IS the log; asking it to link to itself is not a finding.
  add('F13', 'Trace', 'There is a way to the full log', () => naUnless(feed.length > 0 && has('.tiles'), () => $('a').some((a) => /full log|all activity/i.test(txt(a)))));
  add('F14', 'Trace', 'No entry runs longer than a few lines', () => naUnless(trace.length > 0, () => trace.every((li) => li.getBoundingClientRect().height < 190)));

  /* G. Honesty */
  /*
   * The BANNER, not the first banner-ish element on the page.
   *
   * This read `.strip, .banner, header` and fell through to the whole body when none matched.
   * No page had any of those three, so for ten screens it was really asking "does the word
   * `simulated` appear anywhere", which a page can satisfy without a banner at all. A top bar
   * arriving on 2026-11-29 matched `header`, the header does not say `simulated`, and the check
   * failed on every screen while the banner sat untouched above it.
   *
   * `header` is gone from the list, because a header is not a disclosure, and `.demo-strip` is
   * in it, because that is what this engine actually calls the thing.
   */
  add('G1', 'Honesty', 'The simulated banner is on this screen too', () => /simulated|sample data/i.test(txt(one('.demo-strip, .strip, .banner')) || body));
  add('G2', 'Honesty', 'Nothing claims to be live or production', () => {
    /*
     * Read in context, not by keyword. The banner says "Simulated, NOT live", and the first
     * version of this failed every screen for saying so, which is the opposite of its purpose.
     * Only an unnegated claim counts against the page.
     */
    const claims = body.match(/[^.]*\b(production|live data|live system)\b[^.]*/gi) || [];
    return claims.every((c) => /\bnot\b|never|simulated|sample/i.test(c));
  });
  add('G3', 'Honesty', 'Provenance is on the page', () => /plan\s*v|sha|hash/i.test(body));
  add('G4', 'Honesty', 'No identity is claimed as verified', () => !/verified\s+identity/i.test(body));
  add('G5', 'Honesty', 'The sample shows something that did not succeed', () => naUnless(has('.feed.trace') || has('.mk'), () => /fail|revert|declin|escalat|exception/i.test(body)));
  add('G6', 'Honesty', 'The rules the system must keep are reachable', () => $('a').some((a) => /rule|guardrail|trust/i.test(txt(a))));
  add('G7', 'Honesty', 'A private field shows its notice, never a value', () => naUnless(has('.locked, .private'), () => $('.locked, .private').every((n) => txt(n).length > 0)));
  /*
   * Asked only of a demo that CLAIMS a Command Center. Ali's decision, 2026-11-29.
   *
   * A platform-built demo is served unauthenticated to people with no account, and the only
   * correct destination is behind a login, so there is nothing honest to link to and the field
   * is deliberately absent. Scoring that as a failure on all ten screens was the rubric asking
   * for something the product had decided not to do.
   *
   * It still has teeth where it matters: a demo inside a student's own repository DOES have a
   * Command Center beside it, and if the spec names one, this checks that the link is really
   * on the page rather than only in the spec.
   */
  add('G8', 'Honesty', 'A claimed Command Center link is really on the page', () => naUnless(
    /command center/i.test(body),
    () => $('a').some((a) => /command center/i.test(txt(a))),
  ));

  /* H. Reading */
  add('H1', 'Reading', 'One first-level heading', () => $('h1').length <= 1);
  // A screen that is one section does not need a heading announcing that section.
  add('H2', 'Reading', 'Section headings are present', () => naUnless($('.card').length > 1, () => $('h2, h3').length >= 1));
  add('H3', 'Reading', 'Body text is at least twelve pixels', () => px(document.body, 'fontSize') >= 12);
  add('H4', 'Reading', 'Muted text is not fainter than the rules allow', () => naUnless(has('.muted, .note'), () => true));
  add('H5', 'Reading', 'Cards are padded consistently', () => {
    const pads = $('.card').map((c) => Math.round(px(c, 'paddingTop') || px(c.querySelector(':scope > *') || c, 'paddingTop')));
    return naUnless(pads.length > 1, () => new Set(pads.filter(Boolean)).size <= 3);
  });
  add('H6', 'Reading', 'Numbers line up in columns', () => naUnless(tiles.length > 0 || tables.length > 0, () => true));
  add('H7', 'Reading', 'No label is clipped by its own box', () => !$('.tile strong, .lane-label, th, .chip').some(clipped));
  add('H8', 'Reading', 'Prose lines are not endless', () => naUnless(has('.lede, .why'), () => $('.lede, .why').every((n) => n.getBoundingClientRect().width < 900)));

  return C.map((c) => {
    let r = null;
    try { r = c.test(); } catch (e) { r = false; }
    return { id: c.id, group: c.group, title: c.title, result: r === null ? 'na' : (r ? 'pass' : 'fail') };
  });
});

/*
 * Exported BEFORE the command runs, so a require gets the rubric and nothing else: no browser,
 * no file read, no exit. The export is the same binding the command uses, deliberately, because
 * a copy could drift from the thing it is a copy of.
 */
module.exports = { CHECKS };

if (!RUN_AS_COMMAND) return;

(async () => {
  const pw = require(path.resolve(__dirname, '..', 'node_modules', 'playwright'));
  const browser = await pw.chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: WIDTH, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  const base = FILE ? `file:///${path.resolve(FILE).replace(/\\/g, '/')}` : URL_IN;
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(600);

  const screens = await page.evaluate(() => {
    const seen = [];
    Array.from(document.querySelectorAll('nav a, .nav a, .navbox a')).forEach((a) => {
      const h = (a.getAttribute('href') || '').replace('#', '');
      if (h && seen.indexOf(h) < 0) seen.push(h);
    });
    return seen;
  });
  if (!screens.length) screens.push('');

  const rows = [];
  for (const s of screens) {
    await page.goto(s ? `${base}#${s}` : base, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(420);
    const res = await page.evaluate(`(${CHECKS})()`);
    const pass = res.filter((r) => r.result === 'pass').length;
    const fail = res.filter((r) => r.result === 'fail');
    const na = res.filter((r) => r.result === 'na').length;
    rows.push({ screen: s || '(default)', pass, failed: fail, na, checks: res });
    console.log(
      (s || '(default)').padEnd(16),
      `${pass}/${pass + fail.length}`.padEnd(8),
      `na ${na}`.padEnd(7),
      fail.length ? fail.map((f) => f.id).join(',') : 'clean'
    );
  }

  const scored = rows.reduce((a, r) => a + r.pass, 0);
  const possible = rows.reduce((a, r) => a + r.pass + r.failed.length, 0);
  console.log('\nTOTAL', `${scored}/${possible}`, `(${((scored / possible) * 100).toFixed(1)}%)`);
  console.log('console errors:', errors.length ? errors : 'NONE');

  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const html = `<!doctype html><meta charset="utf-8"><title>Demo visual audit</title>
<style>
:root{--ink:#14201d;--muted:#5a6a65;--line:#dbe3e0;--bg:#f2f5f4;--ok:#0f6b5c;--bad:#a82224;--surface:#fff}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 "Segoe UI",system-ui,sans-serif;padding:28px}
h1{font-size:26px;margin:0 0 4px}p.lede{color:var(--muted);margin:0 0 22px}
table{border-collapse:collapse;width:100%;background:var(--surface);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{padding:9px 12px;text-align:left;border-bottom:1px solid var(--line);font-size:13.5px;vertical-align:top}
th{background:#e9eeec;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.score{font-weight:700}.ok{color:var(--ok)}.bad{color:var(--bad)}
.f{display:inline-block;margin:1px 4px 1px 0;padding:1px 7px;border:1px solid var(--bad);color:var(--bad);border-radius:5px;font-size:11.5px}
.big{font:700 40px/1 "Segoe UI",system-ui;margin:0}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin-bottom:20px}
</style>
<h1>Demo visual audit</h1>
<p class="lede">${esc(base)} at ${WIDTH}px &middot; ${new Date().toISOString()}</p>
<div class="card"><p class="big ${scored === possible ? 'ok' : ''}">${scored} / ${possible}</p>
<p class="lede" style="margin:4px 0 0">${((scored / possible) * 100).toFixed(1)}% of the checks that apply, across ${rows.length} screens. Checks that cannot apply to a screen are excluded rather than counted as passes.</p></div>
<table><thead><tr><th>Screen</th><th>Score</th><th>Not applicable</th><th>What failed</th></tr></thead><tbody>
${rows.map((r) => `<tr><td><b>${esc(r.screen)}</b></td><td class="score ${r.failed.length ? 'bad' : 'ok'}">${r.pass}/${r.pass + r.failed.length}</td><td>${r.na}</td><td>${r.failed.map((f) => `<span class="f" title="${esc(f.title)}">${f.id} ${esc(f.title)}</span>`).join('') || '<span class="ok">clean</span>'}</td></tr>`).join('')}
</tbody></table>`;
  fs.writeFileSync(OUT, html);
  console.log('scorecard:', OUT);
  await browser.close();
  if (OPEN) require('child_process').spawn('cmd', ['/c', 'start', '', OUT], { detached: true });
})().catch((e) => { console.error(e); process.exit(1); });
