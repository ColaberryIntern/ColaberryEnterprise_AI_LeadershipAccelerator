/**
 * TWO THINGS THE DATA MODEL COULD NOT SAY: a place, and an amount of money.
 *
 * The field kinds were text, number, enum, ref, date, time, timestamp and boolean. That is the
 * real reason dispatch could never have a map, because no kind could state a location and a map
 * drawn from nothing would be invented geography. It is also why a ledger counts rows instead of
 * reconciling amounts: money was a number, and a number loses its currency.
 *
 * Adding a kind is easy and adding it EVERYWHERE is the work. A kind the engine renders but the
 * visual layer cannot see is a kind that silently never appears in a tile or a target bar, which
 * is the quiet half of "we added a field type". These tests walk all of it: the scaffold's
 * mapping, the engine's rendering, the evidence rules, and the visual layer's own list.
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
import { FIELD_TYPES } from '../demoVisual/visualRules';
import { measuredFields } from '../demoVisual/specReaders';
import { validateOperatingModel } from '../demoShape/operatingModel';

/* eslint-disable @typescript-eslint/no-var-requires */
const PLAN = require('./fixtures/shiftfill-e2e-plan.json');

/** A dispatch business: jobs with a place, a clock, and a price. */
const DATA_MODEL = {
  tables: [
    {
      name: 'job',
      purpose: 'one job to be dispatched',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'site', type: 'geo' },
        { name: 'starts_at', type: 'timestamp' },
        { name: 'ends_at', type: 'timestamp' },
        { name: 'quoted', type: 'money', note: 'USD, no more than 5000 per job' },
        { name: 'status', type: 'enum', note: 'open, assigned, done' },
      ],
    },
    {
      name: 'engineer',
      purpose: 'who goes',
      fields: [{ name: 'id', type: 'id' }, { name: 'name', type: 'text' }],
    },
    {
      name: 'job_event',
      purpose: 'the activity log',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'job_id', type: 'ref', note: 'job' },
        { name: 'occurred_at', type: 'timestamp' },
        { name: 'actor_kind', type: 'enum', note: 'agent, human' },
        { name: 'text', type: 'text' },
      ],
    },
  ],
};

function scaffoldSpec(model: unknown = DATA_MODEL): Record<string, never> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'field-kinds-'));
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
    fs.writeFileSync(path.join(root, 'command-center/data-model.json'), JSON.stringify(model), 'utf8');
    const files = demoKitFiles();
    for (const [kitPath, name] of [
      [DEMO_KIT_SCAFFOLD_PATH, 'scaffold-demo-spec.mjs'],
      [DEMO_KIT_EVENTS_PATH, 'scaffold-demo-events.mjs'],
      [DEMO_KIT_SHAPE_PATH, 'scaffold-shape-to-screens.mjs'],
      [DEMO_KIT_VERSION_PATH, 'scaffold-kit-version.mjs'],
    ] as const) {
      fs.writeFileSync(path.join(root, 'tools', name), files.find((f) => f.path === kitPath)!.content, 'utf8');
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

interface Field { key: string; type: string; currency?: string; max?: number }
const fieldsOf = (spec: Record<string, never>, entity: string): Field[] =>
  ((spec.entities as never as Record<string, { fields: Field[] }>)[entity] || { fields: [] }).fields;

describe('a data model can state a place and an amount', () => {
  let spec: Record<string, never>;
  beforeAll(() => { spec = scaffoldSpec(); }, 60_000);

  it('maps geo to a place the spec carries', () => {
    const site = fieldsOf(spec, 'job').find((f) => f.key === 'site');
    expect(site!.type).toBe('geo');
  });

  it('maps money to an amount, and keeps the currency the note named', () => {
    // 1200 and 1200 are different facts in two currencies, so the currency is part of the value.
    const quoted = fieldsOf(spec, 'job').find((f) => f.key === 'quoted');
    expect(quoted!.type).toBe('money');
    expect(quoted!.currency).toBe('USD');
  });

  it('reads the ceiling out of the note, so a budget can be drawn against its limit', () => {
    expect(fieldsOf(spec, 'job').find((f) => f.key === 'quoted')!.max).toBe(5000);
  });

  it('leaves money with no stated currency alone rather than inventing one', () => {
    const bare = {
      tables: [{
        name: 'job',
        fields: [{ name: 'id', type: 'id' }, { name: 'amount', type: 'money', note: 'what it cost' }],
      }],
    };
    const quoted = fieldsOf(scaffoldSpec(bare), 'job').find((f) => f.key === 'amount');
    expect(quoted!.type).toBe('money');
    expect(quoted!.currency).toBeUndefined();
  });
});

describe('every layer downstream of a field type knows about them', () => {
  it('the visual layer lists them, or it cannot see them at all', () => {
    /*
     * This list is how a reader decides what an `unknown` field is. A kind missing from it is a
     * kind that renders on a screen and is invisible to every tile, bar and chart, which is the
     * failure mode that makes "we added a field type" only half true.
     */
    expect(FIELD_TYPES).toContain('money');
    expect(FIELD_TYPES).toContain('geo');
  });

  it('an amount with a ceiling counts as something to measure', () => {
    const measured = measuredFields({
      key: 'job',
      label: 'Job',
      fields: [
        { key: 'quoted', label: 'Quoted', type: 'money', max: 5000, warn: null, unit: null, values: [], tones: {}, ref: null },
        { key: 'site', label: 'Site', type: 'geo', max: null, warn: null, unit: null, values: [], tones: {}, ref: null },
      ],
    } as never);
    expect(measured.map((f) => f.key)).toEqual(['quoted']);
  });

  it('a place can pay for a dispatch claim, which is what it was added for', () => {
    const problems = validateOperatingModel(
      {
        kind: 'dispatch',
        why: 'Jobs have a place and a time, and engineers move between them.',
        /*
         * The second entity is cited by a NUMBER, not by a name.
         *
         * A mutation that removed `geo` from the place rule survived the first version of this,
         * because `engineer.name` is text and text is also a place. So geo was never the thing
         * being tested. Now the only field that can satisfy "somewhere or someone" is the geo
         * one, which is the whole point of the kind.
         */
        evidence: [
          { entity: 'job', field: 'starts_at' },
          { entity: 'job', field: 'site' },
          { entity: 'engineer', field: 'jobs_today' },
        ],
      },
      {
        job: {
          fields: [
            { key: 'starts_at', type: 'datetime' },
            { key: 'site', type: 'geo' },
          ],
        },
        engineer: { fields: [{ key: 'jobs_today', type: 'number' }] },
      },
    );
    expect(problems).toEqual([]);
  });

  it('an amount can pay for a monitor claim', () => {
    const problems = validateOperatingModel(
      {
        kind: 'monitor',
        why: 'Every job is quoted against a cap and the work is the ones over it.',
        evidence: [
          { entity: 'job', field: 'quoted' },
          { entity: 'job', field: 'starts_at' },
        ],
      },
      { job: { fields: [{ key: 'quoted', type: 'money' }, { key: 'starts_at', type: 'datetime' }] } },
    );
    expect(problems).toEqual([]);
  });
});

describe('the engine draws them, and escapes them', () => {
  const ENGINE = demoKitFiles().find((f) => f.path === DEMO_KIT_ENGINE_PATH)!.content;
  const TAG = '<script type="application/json" id="demo-spec">{}</script>';

  function render(currency: string, place: string): Document {
    const spec = {
      schema_version: 2,
      environment: 'demo',
      app: { name: 'Dispatch', descriptor: 'Jobs', accent: '#C20E1E', persona: { name: 'Dana', role: 'Ops' } },
      nav: [{ group: 'Dispatch', items: [{ screen: 'jobs', label: 'Jobs', icon: 'grid' }] }],
      screens: { jobs: { type: 'list', title: 'Jobs', entity: 'job' } },
      entities: {
        job: {
          label: 'Job',
          plural: 'Jobs',
          /*
           * `ref` is the title, deliberately. The first fixture made `site` the title, and a
           * title renders as the row's LINK rather than going through `show`, so the geo branch
           * was never exercised and `.place` was simply absent.
           */
          title: 'ref',
          columns: ['site', 'quoted'],
          fields: [
            { key: 'ref', label: 'Reference', type: 'text' },
            { key: 'site', label: 'Site', type: 'geo' },
            { key: 'quoted', label: 'Quoted', type: 'money', currency },
          ],
          rows: [{ id: 'j1', ref: 'JOB-1', site: place, quoted: 1234567 }],
        },
      },
      events: [],
    };
    const vc = new VirtualConsole();
    const errors: string[] = [];
    vc.on('jsdomError', (e: Error) => errors.push(e.message));
    /*
     * `</` is escaped on the way in, exactly as `build-standalone.mjs` does it.
     *
     * Found by this test's own payload: a place of `<script>alert(2)</script>` closes the JSON
     * script tag early, the inline spec no longer parses, and the engine falls back to fetching
     * `demo-spec.json`, which in jsdom is `fetch is not defined`. The engine was escaping its
     * output correctly all along; the harness was injecting badly. `<\/` is the same string to
     * `JSON.parse` and is not a closing tag to an HTML parser.
     */
    const injected = JSON.stringify(spec).replace(/<\//g, '<\\/');
    const dom = new JSDOM(
      ENGINE.replace(TAG, `<script type="application/json" id="demo-spec">${injected}</script>`),
      { url: 'https://view.test/demo/#jobs', runScripts: 'dangerously', virtualConsole: vc } as never,
    );
    expect(errors.filter((e) => !/Not implemented/.test(e))).toEqual([]);
    return dom.window.document as Document;
  }

  it('shows an amount with its currency, grouped so a person can read it', () => {
    const doc = render('USD', 'Riverside');
    const money = doc.querySelector('.money')!;
    expect(money.textContent).toBe('USD 1,234,567');
  });

  it('shows a place as text, because a map here would be invented geography', () => {
    const doc = render('USD', 'Riverside');
    expect(doc.querySelector('.place')!.textContent).toBe('Riverside');
  });

  it('ESCAPES both, because the page is public and the values are student-authored', () => {
    /*
     * The currency comes from a note somebody wrote in their own data model and the place comes
     * from a sample row. Every other branch of `show` goes through `esc` and these two had to as
     * well; the mutation that removes it is in the run's break list.
     */
    const doc = render('<img src=x onerror=alert(1)>', '<script>alert(2)</script>');
    expect(doc.querySelectorAll('.money img, .place script').length).toBe(0);
    expect(doc.querySelector('.money')!.textContent).toContain('<img');
    expect(doc.querySelector('.place')!.textContent).toContain('<script>');
  });
});
