/**
 * The screen set follows the business, or says why it could not.
 *
 * The defect these tests are written against: every generated demo led with a Today page of
 * tiles and a table per entity, in groups named Work, Records and System, whatever the business
 * was. The assertions below are mostly about what a person OPENS FIRST, because that is the one
 * decision that makes two demos feel like two products rather than one template.
 */
import { shapeToScreens, SHAPE_KINDS, type ShapeInput } from '../demoScaffold/shapeToScreens';
import { OPERATING_MODELS } from '../demoShape/operatingModel';

/** Shift cover: times, an office, a coverage status. Shapes taken from the live spec. */
const COVERAGE_ENTITIES: ShapeInput['entities'] = {
  gap: {
    label: 'Gap', plural: 'Gaps', status: 'status', columns: ['office', 'shift_window', 'status'],
    fields: [
      { key: 'shift_window', type: 'text' },
      { key: 'office', type: 'ref' },
      { key: 'starts_at', type: 'datetime' },
      { key: 'ends_at', type: 'datetime' },
      { key: 'status', type: 'enum', values: ['uncovered', 'offered', 'covered'] },
    ],
  },
  hygienist: {
    label: 'Hygienist', plural: 'Hygienists', isPeople: true, title: 'name',
    fields: [{ key: 'name', type: 'text' }],
  },
};

/** A loan book: stages, no clock. A different business, and it must not come out the same. */
const PIPELINE_ENTITIES: ShapeInput['entities'] = {
  application: {
    label: 'Application', plural: 'Applications', status: 'stage', columns: ['applicant', 'amount', 'stage'],
    fields: [
      { key: 'applicant', type: 'text' },
      { key: 'amount', type: 'number' },
      { key: 'stage', type: 'enum', values: ['received', 'underwriting', 'approved', 'funded'] },
    ],
  },
};

describe('the screen set follows how the business runs', () => {
  it('opens a coverage business on the calendar, grouped by where the work is', () => {
    const r = shapeToScreens({ kind: 'coverage', primary: 'gap', entities: COVERAGE_ENTITIES });
    expect(r.screens[r.lead].type).toBe('schedule');
    expect(r.screens[r.lead].entity).toBe('gap');
    expect(r.screens[r.lead].group).toBe('office');
    expect(r.notes).toEqual([]);
  });

  it('opens a staged business on the board, staged by the field the business moves through', () => {
    const r = shapeToScreens({ kind: 'pipeline', primary: 'application', entities: PIPELINE_ENTITIES });
    expect(r.screens[r.lead].type).toBe('board');
    expect(r.screens[r.lead].stages).toBe('stage');
    expect(r.notes).toEqual([]);
  });

  /*
   * The whole point, in one assertion. Two businesses, two different first screens. Before this
   * module they were the same Today page with different nouns.
   */
  it('gives two different businesses two different first screens', () => {
    const coverage = shapeToScreens({ kind: 'coverage', primary: 'gap', entities: COVERAGE_ENTITIES });
    const pipeline = shapeToScreens({ kind: 'pipeline', primary: 'application', entities: PIPELINE_ENTITIES });
    expect(coverage.screens[coverage.lead].type).not.toBe(pipeline.screens[pipeline.lead].type);
    expect(coverage.nav[0].group).toBe('Coverage');
    expect(pipeline.nav[0].group).toBe('Pipeline');
  });

  it('never names a group Work, Records and System all at once again', () => {
    const r = shapeToScreens({ kind: 'coverage', primary: 'gap', entities: COVERAGE_ENTITIES });
    const groups = r.nav.map((g) => g.group);
    expect(groups).not.toEqual(['Work', 'Records', 'System']);
    expect(groups[0]).toBe('Coverage');
    expect(groups[groups.length - 1]).toBe('How this works');
  });

  /*
   * A fallback has to be loud. A silent one is how every business ended up looking the same.
   */
  it('says out loud when it claimed a shape the data cannot support', () => {
    const noStages = { ticket: { label: 'Ticket', plural: 'Tickets', fields: [{ key: 'title', type: 'text' }] } };
    const r = shapeToScreens({ kind: 'pipeline', primary: 'ticket', entities: noStages });
    expect(r.notes.join(' ')).toContain('no enum with two or more values');
    expect(r.screens[r.lead].type).toBe('list');
  });

  it('says out loud what is missing, and changes its story when the facts change', () => {
    /*
     * This asserted on `reconciliation`, then on `casefile`, and both now have archetypes. The
     * note it checks has changed meaning with them: there is no longer a kind the engine cannot
     * draw, only one the data cannot support. A dispatch map needs coordinates and no data model
     * in this pipeline can state them, so saying "no archetype yet" would promise work that is
     * never coming, when the honest answer is that the schedule is what this data knows.
     */
    const r = shapeToScreens({ kind: 'dispatch', primary: 'gap', entities: COVERAGE_ENTITIES });
    /*
     * This asserted "a map needs coordinates, and no data model here can state them", which was
     * true until a `geo` field kind was added. The note changed with the facts: the map is now
     * work nobody has done, not something the data cannot support. A note that kept the old
     * wording would be a comment outliving its own reason, which is the failure this whole run
     * started from.
     */
    expect(r.notes.join(' ')).toContain('a map is not built yet');
    expect(r.notes.join(' ')).toContain('work nobody has done');
    expect(r.notes.join(' ')).not.toContain('stand-in');
    // And it still leads with the calendar, which is the point of saying so rather than hiding it.
    expect(r.screens[r.lead].type).toBe('schedule');
  });

  it('refuses a schedule for a business with nothing on a clock', () => {
    const r = shapeToScreens({ kind: 'coverage', primary: 'application', entities: PIPELINE_ENTITIES });
    expect(r.notes.join(' ')).toContain('fewer than two date fields');
    expect(r.screens[r.lead].type).not.toBe('schedule');
  });

  it('still gives every record a list, so nothing becomes unopenable', () => {
    const r = shapeToScreens({ kind: 'coverage', primary: 'gap', entities: COVERAGE_ENTITIES });
    for (const key of Object.keys(COVERAGE_ENTITIES)) {
      expect(r.screens[`${key}-list`]).toBeDefined();
      expect(r.screens[`${key}-list`].entity).toBe(key);
    }
  });

  it('keeps the trust screens on every demo, because they are the product not the workflow', () => {
    for (const kind of ['coverage', 'pipeline', 'catalog'] as const) {
      const entities = kind === 'pipeline' ? PIPELINE_ENTITIES : COVERAGE_ENTITIES;
      const primary = kind === 'pipeline' ? 'application' : 'gap';
      const r = shapeToScreens({ kind, primary, entities });
      expect(r.screens['who-does-what'].type).toBe('roster');
      expect(r.screens.rules.type).toBe('rules');
    }
  });

  it('leads a decision business with the queue the caller built, not a new screen', () => {
    const r = shapeToScreens({
      kind: 'queue', primary: 'gap', entities: COVERAGE_ENTITIES, queueScreen: 'approvals',
    });
    expect(r.lead).toBe('approvals');
    expect(r.nav[0].group).toBe('Decisions');
    // It must not invent a second approvals screen beside the caller's own.
    expect(r.screens.approvals).toBeUndefined();
  });

  it('puts the activity log with the records when the caller derived one', () => {
    const r = shapeToScreens({
      kind: 'coverage', primary: 'gap', entities: COVERAGE_ENTITIES, feedScreen: 'activity',
    });
    const records = r.nav.find((g) => g.group === 'Records')!;
    expect(records.items.map((i) => i.screen)).toContain('activity');
  });
});

/*
 * THE MIRROR CANNOT DRIFT.
 *
 * `shapeToScreens` is emitted as a standalone `.mjs` that runs in a student's repo, where
 * `../demoShape/operatingModel` does not exist, so the list of kinds is written twice by
 * necessity. This is the test that makes the second copy safe: add a ninth model to the contract
 * and this fails until the archetype table knows what to do with it, instead of the engine
 * quietly leading that business with a table.
 */
describe('the kinds the shape map knows are the kinds the contract allows', () => {
  it('has an archetype entry for every operating model, and no extras', () => {
    expect([...SHAPE_KINDS].sort()).toEqual([...OPERATING_MODELS].sort());
  });
});

/** A business that watches a number against a limit. The meter is what makes it a monitor. */
const MONITOR_ENTITIES: ShapeInput['entities'] = {
  ticket: {
    label: 'Ticket', plural: 'Tickets', status: 'status', columns: ['customer', 'minutes_open', 'status'],
    fields: [
      { key: 'customer', type: 'text' },
      { key: 'opened_at', type: 'datetime' },
      { key: 'minutes_open', type: 'meter' },
      { key: 'status', type: 'enum', values: ['open', 'answered'] },
    ],
  },
};

describe('a business that watches limits opens on the monitor', () => {
  it('leads with the monitor, measured by the field that states a limit', () => {
    const r = shapeToScreens({ kind: 'monitor', primary: 'ticket', entities: MONITOR_ENTITIES });
    expect(r.screens[r.lead].type).toBe('monitor');
    expect(r.screens[r.lead].measure).toBe('minutes_open');
    expect(r.nav[0].group).toBe('Signals');
    expect(r.notes).toEqual([]);
  });

  it('refuses a monitor for records where nothing states a limit', () => {
    /*
     * A `number` is not a `meter`: the difference is that the data model said "target 30
     * minutes" for one and nothing for the other. Without a limit there is nothing to be over,
     * and an alarm with no threshold behind it is worse than the table it replaced.
     */
    const noLimit = {
      ticket: {
        ...MONITOR_ENTITIES.ticket,
        fields: [{ key: 'customer', type: 'text' }, { key: 'minutes_open', type: 'number' }],
      },
    };
    const r = shapeToScreens({ kind: 'monitor', primary: 'ticket', entities: noLimit });
    expect(r.notes.join(' ')).toContain('states a limit');
    expect(r.screens[r.lead].type).toBe('list');
  });

  it('no longer calls itself a stand-in, because the engine can draw it now', () => {
    const r = shapeToScreens({ kind: 'monitor', primary: 'ticket', entities: MONITOR_ENTITIES });
    expect(r.notes.join(' ')).not.toContain('stand-in');
  });
});

/** Two records of one truth: invoices, and the payments that point back at them. */
const LEDGER_ENTITIES: ShapeInput['entities'] = {
  invoice: {
    label: 'Invoice', plural: 'Invoices', title: 'customer', columns: ['customer', 'amount'],
    fields: [{ key: 'customer', type: 'text' }, { key: 'amount', type: 'number' }],
  },
  payment: {
    label: 'Payment', plural: 'Payments', title: 'reference',
    fields: [
      { key: 'reference', type: 'text' },
      { key: 'invoice_id', type: 'ref', ref: 'invoice' },
    ],
  },
};

describe('a business reconciling two records opens on the ledger', () => {
  it('leads with the ledger, against the side that points back at it', () => {
    const r = shapeToScreens({ kind: 'reconciliation', primary: 'invoice', entities: LEDGER_ENTITIES });
    expect(r.screens[r.lead].type).toBe('ledger');
    expect(r.screens[r.lead].against).toBe('payment');
    expect(r.screens[r.lead].via).toBe('invoice_id');
    expect(r.nav[0].group).toBe('Exceptions');
    expect(r.notes).toEqual([]);
  });

  it('refuses a ref that points at a third record rather than at this one', () => {
    /*
     * A ref to somewhere else is not a second record of THIS truth. Taking any ref at all would
     * build a ledger comparing invoices against a table that never mentions them, and the engine
     * would then refuse it and fall back to a list, which is a worse place to find out.
     */
    const elsewhere = {
      invoice: LEDGER_ENTITIES.invoice,
      payment: {
        ...LEDGER_ENTITIES.payment,
        fields: [{ key: 'reference', type: 'text' }, { key: 'batch_id', type: 'ref', ref: 'payment' }],
      },
    };
    const r = shapeToScreens({ kind: 'reconciliation', primary: 'invoice', entities: elsewhere });
    expect(r.notes.join(' ')).toContain('nothing points at');
    expect(r.screens[r.lead].type).toBe('list');
  });

  it('no longer calls itself a stand-in, because the engine can draw it now', () => {
    const r = shapeToScreens({ kind: 'reconciliation', primary: 'invoice', entities: LEDGER_ENTITIES });
    expect(r.notes.join(' ')).not.toContain('stand-in');
  });
});

/** A claim, the documents that gather on it, and the notes written about it. */
const CASE_ENTITIES: ShapeInput['entities'] = {
  claim: {
    label: 'Claim', plural: 'Claims', title: 'reference', status: 'stage', columns: ['reference', 'stage'],
    fields: [
      { key: 'reference', type: 'text' },
      { key: 'opened_at', type: 'datetime' },
      { key: 'stage', type: 'enum', values: ['open', 'decided'] },
    ],
  },
  document: {
    label: 'Document', plural: 'Documents', title: 'name',
    fields: [{ key: 'name', type: 'text' }, { key: 'claim_id', type: 'ref', ref: 'claim' }],
  },
};

describe('a business built around one subject opens inside a case', () => {
  it('leads with the case file, named after the record it is about', () => {
    const r = shapeToScreens({ kind: 'casefile', primary: 'claim', entities: CASE_ENTITIES });
    expect(r.screens[r.lead].type).toBe('casefile');
    expect(r.screens[r.lead].entity).toBe('claim');
    expect(r.screens[r.lead].title).toBe('Claim file');
    expect(r.nav[0].group).toBe('Cases');
    expect(r.notes).toEqual([]);
  });

  it('refuses a case file for a record nothing gathers on', () => {
    /*
     * With nothing pointing at the subject there are no documents, events or decisions to show,
     * and the page collapses to a facts panel on its own, which is a worse list than a list.
     */
    const alone = { claim: CASE_ENTITIES.claim };
    const r = shapeToScreens({ kind: 'casefile', primary: 'claim', entities: alone });
    expect(r.notes.join(' ')).toContain('nothing points at');
    expect(r.screens[r.lead].type).toBe('list');
  });
});

describe('every operating model now leads with something chosen', () => {
  /*
   * The whole arc in one assertion. Eight kinds, and not one of them silently falls back to a
   * table any more: each either draws its own shape or says in `notes` exactly what stopped it.
   */
  it('gives all eight kinds a lead screen that is not an unexplained list', () => {
    const cases: Array<[ShapeInput['kind'], string, ShapeInput['entities']]> = [
      ['queue', 'gap', COVERAGE_ENTITIES],
      ['pipeline', 'application', PIPELINE_ENTITIES],
      ['coverage', 'gap', COVERAGE_ENTITIES],
      ['dispatch', 'gap', COVERAGE_ENTITIES],
      ['casefile', 'claim', CASE_ENTITIES],
      ['reconciliation', 'invoice', LEDGER_ENTITIES],
      ['monitor', 'ticket', MONITOR_ENTITIES],
      ['catalog', 'gap', COVERAGE_ENTITIES],
    ];
    const led = cases.map(([kind, primary, entities]) => {
      const r = shapeToScreens({ kind, primary, entities, queueScreen: kind === 'queue' ? 'approvals' : undefined });
      return { kind, type: r.screens[r.lead] ? r.screens[r.lead].type : 'approvals', explained: r.notes.length > 0 };
    });
    expect(led).toEqual([
      // The queue screen is the caller's, so there is no screen of this module's to look up.
      { kind: 'queue', type: 'approvals', explained: false },
      { kind: 'pipeline', type: 'board', explained: false },
      { kind: 'coverage', type: 'schedule', explained: false },
      { kind: 'dispatch', type: 'schedule', explained: true },
      { kind: 'casefile', type: 'casefile', explained: false },
      { kind: 'reconciliation', type: 'ledger', explained: false },
      { kind: 'monitor', type: 'monitor', explained: false },
      // A catalog IS a list of records: that is the shape, not a fallback to one.
      { kind: 'catalog', type: 'list', explained: false },
    ]);
  });
});
