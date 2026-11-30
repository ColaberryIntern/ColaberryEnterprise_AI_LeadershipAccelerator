/**
 * THE HUNDRED-CHECK RUBRIC, RUN AUTOMATICALLY INSTEAD OF WHEN SOMEBODY REMEMBERS.
 *
 * `scripts/demoVisualAudit.js` scores a demo against the console it is meant to read like. It
 * needs a browser, CI installs the playwright package but no browsers, and so the rubric only
 * ever ran when a person thought to run it. A score nobody runs is not a gate.
 *
 * The rubric itself is a function of `document`, so this drives the SAME exported `CHECKS` over
 * a demo built by the shipped scaffold and rendered in jsdom. One definition, two drivers: the
 * script for a real browser, this for every commit.
 *
 * ## What it can and cannot see, said out loud
 *
 * jsdom has no layout. `getBoundingClientRect` returns zeros, `scrollWidth` and `clientWidth`
 * are 0, and `getComputedStyle(el, '::before')` is not implemented. Eight checks therefore pass
 * no matter what the page does, which is worse than failing, and H3 fails no matter what the
 * page does, because the engine sets body type with a `font:` shorthand that jsdom reports as
 * "". All nine are EXCLUDED BY NAME below rather than scored, and the list is asserted to be
 * exactly those nine so a tenth cannot join it quietly.
 *
 * ## Why the gate is a set and not a number
 *
 * A floor measured from today's score can never fail; it is a tautology wearing a number. The
 * real assertion is that the set of failing checks stays inside `KNOWN_GAPS`, which catches a
 * NEW failure even when the total holds, plus the complement: every listed gap must still fail,
 * so a gap that gets fixed forces its own deletion instead of rotting into a permanent blind
 * spot.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { JSDOM, VirtualConsole } from './jsdomForTests';
import { demoKitFiles } from '../demoKit';
import {
  DEMO_KIT_ENGINE_PATH,
  DEMO_KIT_SCAFFOLD_PATH,
  DEMO_KIT_EVENTS_PATH,
  DEMO_KIT_SHAPE_PATH,
  DEMO_KIT_VERSION_PATH,
} from '../connectedDemoStory';

/* eslint-disable @typescript-eslint/no-var-requires */
const PLAN = require('./fixtures/shiftfill-e2e-plan.json');
const { CHECKS } = require(
  path.resolve(__dirname, '..', '..', '..', '..', '..', 'scripts', 'demoVisualAudit.js'),
) as { CHECKS: string };

/**
 * Checks jsdom cannot judge, each with the reason it cannot.
 *
 * Excluded rather than scored: a check that always passes inflates the result with something
 * that is not being measured, and a check that always fails would be committed below as a
 * product gap that does not exist.
 */
const JSDOM_BLIND: Record<string, string> = {
  A12: 'documentElement.scrollWidth and clientWidth are both 0, so no page can scroll sideways',
  B12: 'clientHeight is 0, so tiles always look like one row',
  E8: 'scrollWidth is 0, so no table is ever cut off',
  F12: "getComputedStyle(el, '::before') is not implemented and returns empty",
  F14: 'getBoundingClientRect().height is 0, so no entry is ever too tall',
  H7: 'clipping is measured from rects, which are all zero',
  H8: 'getBoundingClientRect().width is 0, so no line is ever too long',
  C19: 'collision is measured from rects; it fails whenever both labels exist, never otherwise',
  H3: "the engine sets body type with a `font:` shorthand, which jsdom reports as an empty string",
};

/**
 * The failures that exist today, each with its reason. Pre-existing and small; recorded so a
 * NEW one is visible immediately rather than hiding inside an unchanged total.
 */
const KNOWN_GAPS: Array<{ screen: string; id: string; why: string }> = [
  { screen: 'today', id: 'B2', why: 'this fixture produces fewer than the three headline tiles the reference leads with' },
  { screen: 'today', id: 'B9', why: 'the counts this fixture yields are not links, so a tile leads nowhere' },
  { screen: 'today', id: 'D1', why: 'no agent in this plan needs a release, so there is no approval queue to gather' },
  { screen: 'hygienists', id: 'E5', why: 'a people table has no state column, so there is no pill for the rubric to find' },
  { screen: 'rules', id: 'E5', why: 'the guardrail table states rules rather than state, so the same applies' },
];

/**
 * A coarse second assertion, written as a literal so it cannot be derived from the run it checks.
 *
 * 193 of 198 applicable checks pass today across six screens, and the five that do not are
 * exactly the five recorded below. 190 leaves a little room for a screen set that shifts without
 * getting worse, while still falling over if a whole screen stops carrying its furniture.
 */
const FLOOR = 190;

interface CheckResult { id: string; group: string; title: string; result: 'pass' | 'fail' | 'na' }

const DATA_MODEL = {
  tables: [
    {
      name: 'gap',
      purpose: 'one unfilled shift',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'office', type: 'text' },
        { name: 'starts_at', type: 'timestamp' },
        { name: 'ends_at', type: 'timestamp' },
        { name: 'minutes_to_fill', type: 'number', note: 'target 30 minutes from detection' },
        { name: 'status', type: 'enum', note: 'open, offered, filled' },
      ],
    },
    {
      name: 'hygienist',
      purpose: 'a person who can take a shift',
      fields: [{ name: 'id', type: 'id' }, { name: 'name', type: 'text' }, { name: 'mobile', type: 'text' }],
    },
    {
      name: 'offer_event',
      purpose: 'the activity log',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'gap_id', type: 'ref', note: 'gap' },
        { name: 'occurred_at', type: 'timestamp' },
        { name: 'actor_kind', type: 'enum', note: 'agent, human' },
        { name: 'text', type: 'text' },
      ],
    },
  ],
};

/** Run the SHIPPED scaffold over a fixture repo and return the spec it writes. */
function scaffoldSpec(): Record<string, unknown> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rubric-gate-'));
  try {
    for (const d of ['.colaberry', 'command-center', 'tools', 'demo']) {
      fs.mkdirSync(path.join(root, d), { recursive: true });
    }
    fs.writeFileSync(path.join(root, '.colaberry/plan.json'), JSON.stringify(PLAN), 'utf8');
    fs.writeFileSync(path.join(root, '.colaberry/manifest.json'), JSON.stringify({
      plan_version: '3',
      plan_sha256: '4f3c21aa9b0e7d5612348899aabbccddeeff00112233445566778899aabbccdd',
      generated_at: '2026-01-05T12:00:00Z',
    }), 'utf8');
    fs.writeFileSync(path.join(root, 'command-center/data-model.json'), JSON.stringify(DATA_MODEL), 'utf8');

    const files = demoKitFiles();
    for (const [kitPath, name] of [
      [DEMO_KIT_SCAFFOLD_PATH, 'scaffold-demo-spec.mjs'],
      [DEMO_KIT_EVENTS_PATH, 'scaffold-demo-events.mjs'],
      [DEMO_KIT_SHAPE_PATH, 'scaffold-shape-to-screens.mjs'],
      [DEMO_KIT_VERSION_PATH, 'scaffold-kit-version.mjs'],
    ] as const) {
      fs.writeFileSync(
        path.join(root, 'tools', name),
        files.find((f) => f.path === kitPath)!.content,
        'utf8',
      );
    }
    execFileSync(process.execPath, [path.join(root, 'tools/scaffold-demo-spec.mjs'), '--repo', root], {
      encoding: 'utf8',
      cwd: root,
    });
    return JSON.parse(fs.readFileSync(path.join(root, 'demo/demo-spec.json'), 'utf8'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

interface Scored {
  failures: Array<{ screen: string; id: string }>;
  scored: number;
  possible: number;
  screens: string[];
  blindSeen: Set<string>;
  errors: string[];
}

function scoreEveryScreen(): Scored {
  const spec = scaffoldSpec();
  const engine = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH)!.content;
  const TAG = '<script type="application/json" id="demo-spec">{}</script>';
  const html = engine.replace(TAG, `<script type="application/json" id="demo-spec">${JSON.stringify(spec)}</script>`);

  const vc = new VirtualConsole();
  const errors: string[] = [];
  vc.on('jsdomError', (e: Error) => errors.push(e.message));
  const dom = new JSDOM(html, {
    url: 'https://view.test/demo/',
    runScripts: 'dangerously',
    virtualConsole: vc,
    pretendToBeVisual: true,
  } as never);

  const win = dom.window as unknown as {
    location: { hash: string };
    dispatchEvent: (e: unknown) => void;
    Event: new (t: string) => unknown;
    eval: (s: string) => CheckResult[];
  };

  const screens = Object.keys((spec.screens || {}) as Record<string, unknown>);
  const failures: Array<{ screen: string; id: string }> = [];
  const blindSeen = new Set<string>();
  let scored = 0;
  let possible = 0;

  for (const screen of screens) {
    win.location.hash = `#${screen}`;
    win.dispatchEvent(new win.Event('hashchange'));
    for (const r of win.eval(`(${CHECKS})()`)) {
      if (r.id in JSDOM_BLIND) { blindSeen.add(r.id); continue; }
      if (r.result === 'na') continue;
      possible += 1;
      if (r.result === 'pass') scored += 1;
      else failures.push({ screen, id: r.id });
    }
  }
  return { failures, scored, possible, screens, blindSeen, errors };
}

describe('the demo rubric, as a gate rather than a number somebody runs', () => {
  let run: Scored;
  beforeAll(() => { run = scoreEveryScreen(); }, 60_000);

  it('scores every screen the scaffold produced, not just the first', () => {
    expect(run.screens.length).toBeGreaterThanOrEqual(5);
    expect(run.possible).toBeGreaterThan(100);
  });

  it('reports NO failure outside the ones recorded here', () => {
    /*
     * The real gate. A new failure shows up by name with the screen it is on, even if the total
     * stays where it was, which is what a numeric floor alone would miss.
     */
    const known = new Set(KNOWN_GAPS.map((g) => `${g.screen}:${g.id}`));
    const unexpected = run.failures
      .map((f) => `${f.screen}:${f.id}`)
      .filter((k) => !known.has(k));
    expect(unexpected).toEqual([]);
  });

  it('still sees every gap it has recorded, so a fixed one must be deleted', () => {
    /*
     * The complement, and the half that stops a subset gate from rotting. Without it a gap that
     * gets fixed stays on the list forever and a later regression back into that exact check on
     * that exact screen is invisible, permanently.
     */
    const seen = new Set(run.failures.map((f) => `${f.screen}:${f.id}`));
    const stale = KNOWN_GAPS.map((g) => `${g.screen}:${g.id}`).filter((k) => !seen.has(k));
    expect(stale).toEqual([]);
  });

  it('holds the score at or above the committed floor', () => {
    // Coarse, second, and a literal: a floor derived from the run it is checking proves nothing.
    expect(run.scored).toBeGreaterThanOrEqual(FLOOR);
  });

  it('excludes exactly the nine checks jsdom cannot judge, and no others', () => {
    /*
     * The list is the honest part of this gate. Seven of these always pass here and two always
     * fail, so scoring them would either inflate the number or commit a fabricated product gap.
     * Asserting the exact membership stops a tenth being added to make a red test go green.
     */
    expect(Object.keys(JSDOM_BLIND).sort()).toEqual(
      ['A12', 'B12', 'C19', 'E8', 'F12', 'F14', 'H3', 'H7', 'H8'],
    );
    for (const reason of Object.values(JSDOM_BLIND)) expect(reason.length).toBeGreaterThan(20);
  });

  it('every excluded check was actually encountered, so the list is not stale either', () => {
    // A blind entry for a check that no longer exists would be a comment pretending to be a rule.
    const missing = Object.keys(JSDOM_BLIND).filter((id) => !run.blindSeen.has(id));
    expect(missing).toEqual([]);
  });

  it('renders without a page error that is not a known jsdom gap', () => {
    const unexpected = run.errors.filter((e) => !/Not implemented: window\.(scrollTo|computedStyle)/.test(e));
    expect(unexpected).toEqual([]);
  });

  it('records a reason for every gap, so the list stays readable', () => {
    for (const gap of KNOWN_GAPS) expect(gap.why.length).toBeGreaterThan(20);
  });
});
