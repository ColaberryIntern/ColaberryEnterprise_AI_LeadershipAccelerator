/**
 * A declared shape with no screen to show it: reported, never refused.
 *
 * The first version of this was a REFUSAL, and it would have taken working demos offline. The
 * scaffold's `leadScreen` returns null plus a note whenever the data cannot carry the archetype,
 * and those data requirements are strictly stronger than the evidence rules a claim is validated
 * against: coverage needs two date fields while the evidence rule needs one time field, monitor
 * needs a `meter` while the rule accepts a `number`, pipeline needs an enum with two or more
 * values while the rule accepts any enum. So a valid spec routinely and correctly ships without
 * its archetype screen.
 *
 * These tests are mostly about the SILENCE. A finding on demos that are working as designed
 * teaches a reviewer that findings are noise, and then the ones that matter go unread too.
 */
import { operatingModelFindings } from '../demoSpec/contract';

const coverageClaim = {
  kind: 'coverage',
  why: 'Shifts sit on a clock and only a person can cover one.',
  evidence: [
    { entity: 'gap', field: 'starts_at' },
    { entity: 'gap', field: 'office' },
    { entity: 'hygienist', field: 'name' },
  ],
};

/** Two date fields on `gap`, so a schedule COULD have been drawn. */
const supported = {
  gap: {
    fields: [
      { key: 'office', type: 'text' },
      { key: 'starts_at', type: 'datetime' },
      { key: 'ends_at', type: 'datetime' },
    ],
  },
  hygienist: { fields: [{ key: 'name', type: 'text' }] },
};

/** One date field, so the scaffold would have fallen back on purpose. */
const unsupported = {
  gap: {
    fields: [
      { key: 'office', type: 'text' },
      { key: 'starts_at', type: 'datetime' },
    ],
  },
  hygienist: { fields: [{ key: 'name', type: 'text' }] },
};

const spec = (over: Record<string, unknown> = {}) => ({
  app: { name: 'Coverage', operating_model: coverageClaim },
  entities: supported,
  screens: { schedule: { type: 'schedule', entity: 'gap' } },
  ...over,
});

describe('a declared shape with no screen to show it', () => {
  it('says nothing when the archetype screen is there', () => {
    expect(operatingModelFindings(spec())).toEqual([]);
  });

  it('REPORTS when the data would have carried the screen and the screen is gone', () => {
    const r = operatingModelFindings(spec({ screens: { gaps: { type: 'list', entity: 'gap' } } }));
    expect(r).toHaveLength(1);
    expect(r[0].message).toContain('coverage');
    expect(r[0].message).toContain('schedule');
    expect(r[0].path).toBe('app.operating_model');
  });

  it('STAYS SILENT when the data could never have carried it, because that is the designed fallback', () => {
    /*
     * The single most important assertion here. One date field is not a clock, the scaffold
     * deliberately leads with the records and says so, and a finding on that would fire on
     * demos that are working exactly as intended.
     */
    const r = operatingModelFindings(spec({
      entities: unsupported,
      screens: { gaps: { type: 'list', entity: 'gap' } },
    }));
    expect(r).toEqual([]);
  });

  it('says nothing about a spec that claims nothing', () => {
    expect(operatingModelFindings(spec({ app: { name: 'Coverage' } }))).toEqual([]);
  });

  it('reports a kind that is not an operating model at all', () => {
    const r = operatingModelFindings(spec({
      app: { name: 'X', operating_model: { ...coverageClaim, kind: 'kanban' } },
    }));
    expect(r).toHaveLength(1);
    expect(r[0].path).toBe('app.operating_model.kind');
  });

  it('picks the record the evidence is mostly about, not the first one it sees', () => {
    /*
     * `hygienist` is cited first; `gap` is cited twice and is what the business runs on. Taking
     * the first citation would ask whether the HYGIENIST carries two dates, which it does not,
     * and the finding would vanish for the wrong reason.
     */
    const claim = {
      ...coverageClaim,
      evidence: [
        { entity: 'hygienist', field: 'name' },
        { entity: 'gap', field: 'starts_at' },
        { entity: 'gap', field: 'ends_at' },
      ],
    };
    const r = operatingModelFindings(spec({
      app: { name: 'Coverage', operating_model: claim },
      screens: { gaps: { type: 'list', entity: 'gap' } },
    }));
    expect(r).toHaveLength(1);
    expect(r[0].message).toContain('"gap"');
  });

  it('finds the screen by TYPE, wherever it is keyed and whatever it is named', () => {
    const r = operatingModelFindings(spec({
      screens: { 'whatever-the-agent-called-it': { type: 'schedule', entity: 'gap' } },
    }));
    expect(r).toEqual([]);
  });

  it('survives a spec that is missing, empty or the wrong shape', () => {
    for (const bad of [null, undefined, 42, 'spec', [], {}, { app: 1 }, { app: { operating_model: 'coverage' } }]) {
      expect(() => operatingModelFindings(bad)).not.toThrow();
      expect(operatingModelFindings(bad)).toEqual([]);
    }
  });

  it('stays silent when the evidence names no entity this spec has', () => {
    // Nothing to reason about: the unprovable claim is `connectedDemoStore`'s refusal, not a
    // finding here, and guessing a primary would invent the thing the report is about.
    const r = operatingModelFindings(spec({
      app: { name: 'C', operating_model: { ...coverageClaim, evidence: [{ entity: 'nowhere' }] } },
      screens: { gaps: { type: 'list', entity: 'gap' } },
    }));
    expect(r).toEqual([]);
  });
});
