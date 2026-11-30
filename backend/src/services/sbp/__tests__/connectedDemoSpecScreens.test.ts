/**
 * A student who publishes from the portal gets a DEMO, not an audit trail.
 *
 * ## The defect this closes
 *
 * `buildConnectedDemoSpec` emitted `screens: {}`, `entities: {}` and `nav: []` with a trust
 * timeline beside them. Rendered, that is one nav item, one card, four audit lines and 192
 * words. Every one of those lines is true and the page is honest, and it is the wrong artifact
 * for a student to open on a demo day.
 *
 * Nothing failed, because nothing asked. The contract tests checked the spec was VALID, and an
 * empty screen map is perfectly valid. The visual rules then drew nothing, correctly, because
 * there was nothing to draw.
 *
 * ## Why this file rather than more cases in the store's tests
 *
 * `connectedDemoStore.test.ts` is about persistence: one row, one token, the refusals. This is
 * about what the generator DERIVES, which is a different question and now has a different
 * answer. The two were conflated before, which is part of why the gap lasted.
 */
import { buildConnectedDemoSpec } from '../connectedDemoSpec';
import { ConnectedDemoDataModelMissing } from '../connectedDemoSpec';

/* eslint-disable @typescript-eslint/no-var-requires */
const PLAN = require('./fixtures/shiftfill-e2e-plan.json');

/** A data model in the shape STORY-000 writes: tables, each with typed fields. */
const MODEL = {
  tables: [
    {
      name: 'gap',
      purpose: 'one unfilled shift',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'office', type: 'text' },
        { name: 'starts_at', type: 'timestamp' },
        { name: 'ends_at', type: 'timestamp' },
        { name: 'minutes_to_fill', type: 'number', note: 'target 30 minutes' },
        { name: 'status', type: 'enum', note: 'open, offered, filled' },
      ],
    },
    {
      name: 'hygienist',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'name', type: 'text' },
        { name: 'mobile', type: 'text' },
      ],
    },
    {
      name: 'offer',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'gap_id', type: 'ref', note: 'gap' },
        { name: 'hygienist_id', type: 'ref', note: 'hygienist' },
        { name: 'response', type: 'enum', note: 'pending, accepted, declined' },
      ],
    },
  ],
};

const build = (dataModel: unknown = MODEL) => buildConnectedDemoSpec({
  plan: PLAN as never,
  dataModel,
  planSha: '4f3c21aa9b0e7d5612348899aabbccddeeff00112233445566778899aabbccdd',
  planVersion: '3',
  generatedAt: '2026-01-05T12:00:00Z',
});

describe('the publish path derives a real demo from the uploaded data model', () => {
  const spec = build();

  it('produces screens, entities and navigation, where it produced none', () => {
    const screens = Object.keys(spec.screens || {});
    const entities = Object.keys(spec.entities || {});
    expect(screens.length).toBeGreaterThan(3);
    expect(entities.sort()).toEqual(['gap', 'hygienist', 'offer']);
    expect((spec.nav || []).length).toBeGreaterThan(0);
  });

  it('gives every table rows, so the screens have something to show', () => {
    const entities = spec.entities as Record<string, { rows: unknown[] }>;
    for (const [key, e] of Object.entries(entities)) {
      expect({ table: key, rows: e.rows.length > 0 }).toEqual({ table: key, rows: true });
    }
  });

  it('still carries the trust timeline it always did', () => {
    expect(spec.events.length).toBeGreaterThan(3);
    const statuses = new Set(spec.events.map((e) => e.status));
    // A timeline where everything succeeded is the demo the trust standard exists to prevent.
    expect(statuses.size).toBeGreaterThan(1);
    for (const e of spec.events) expect(e.actor.verified).toBe(false);
  });

  it('keeps the PLATFORM\'s app identity, not the plan\'s', () => {
    /*
     * The one thing this path must not take from the scaffold. The spec is served publicly, so
     * the name is derived structurally from the data model and the persona is a fixture, rather
     * than whatever a student happened to call their project.
     */
    const app = spec.app as unknown as { name: string; persona: { name: string } };
    expect(app.name).toBe('Gap console');
    expect(app.persona.name).toBe('Sam Rivera');
  });

  it('records which plan produced it, and never the project name', () => {
    expect(spec.source?.plan_version).toBe('3');
    expect(spec.source?.generated_at).toBe('2026-01-05T12:00:00Z');
    // `project` is the one provenance field that could identify someone.
    expect(spec.source?.project).toBeUndefined();
  });

  it('is DETERMINISTIC: the same plan and model give the same demo', () => {
    // A demo whose contents change on every regeneration cannot be screenshotted, cited in a
    // review, or compared with itself.
    expect(JSON.stringify(build())).toBe(JSON.stringify(build()));
  });

  it('still refuses when STORY-000 has not finished', () => {
    // The decision of 2026-11-20, unchanged by any of this: a demo invented without a data
    // model would show tables the student's system does not have.
    /*
     * `null`, not `undefined`: `build` gives `dataModel` a default, so passing undefined hands
     * it the good model and the test passed for the wrong reason until this line was written
     * the other way. A refusal test that cannot see the refusal is worse than none.
     */
    expect(() => build(null)).toThrow(ConnectedDemoDataModelMissing);
    expect(() => build({ tables: [] })).toThrow(ConnectedDemoDataModelMissing);
    expect(() => build('not an object')).toThrow(ConnectedDemoDataModelMissing);
  });
});
