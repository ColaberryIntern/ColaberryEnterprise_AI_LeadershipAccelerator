/**
 * D8: the distinctness gate.
 *
 * This is the test the whole demo-design ladder was missing. D1 through D4 each proved that a
 * demo COULD look different; not one of them could tell whether any two actually did, and that is
 * why the sameness survived four merged tickets and a production deploy. A system passes every
 * test about its pieces while producing one look.
 *
 * Two things have to hold, and the second is what makes the first mean anything:
 *
 *   1. Five plans for five different businesses produce five looks that differ in at least four
 *      of the six token groups, pairwise.
 *   2. The SAME measurement over the SAME corpus scores ZERO on the engine as it behaved before
 *      the chooser landed. A gate written after a fix, which passes, is indistinguishable from a
 *      gate that asserts nothing.
 */
import {
  resolveLook,
  samenessFailures,
  distinctLooks,
  describeLook,
  DISTINCTNESS_BAR,
  GROUP_COUNT,
  type LabeledSpec,
} from '../demoShape/designDistinctness';
import { differingGroups, TOKEN_GROUPS } from '../demoShape/designTokens';
import { ATTENTION_MODEL_RULES, computeSignals } from '../demoShape/attentionModel';

const at = (dayOffset: number, minutes: number): string =>
  new Date(Date.UTC(2026, 0, 1 + dayOffset, 0, minutes)).toISOString();

/*
 * ------------------------------------------------------------------ the corpus
 *
 * Five plans, written to be five different businesses rather than five variations of one. Each
 * earns its room from the EVENT STREAM and its trade from its NOUNS, and nothing below states a
 * claim: these are specs shaped like the ones the scaffold actually emits, which is the only kind
 * the gate is worth running over. The comment on each says which signals carry it, so a reader
 * who breaks one knows what they broke.
 */

/** GATE and CLINICAL: every piece of work stops for a clinician, and most of it requires it. */
const ward: LabeledSpec = {
  label: 'hospital ward release',
  spec: {
    app: { name: 'Ward', descriptor: 'Releases every discharge.', persona: { name: 'R', role: 'Nurse' } },
    entities: { patient: {}, encounter: {} },
    screens: { triage: {} },
    events: [0, 1, 2].map((i) => ({
      occurred_at: at(0, i * 10),
      work_id: `w${i}`,
      actor: { type: 'agent' },
      autonomy_tier: 'A2',
      action: 'discharge',
      policy_refs: ['hipaa'],
      reason_summary: 'Held for the charge nurse.',
      approval: { required: true, status: 'pending' },
    })),
  },
};

/** COMPANION and LOGISTICS: a dispatcher and an agent working the same load, turn by turn. */
const freight: LabeledSpec = {
  label: 'freight dispatch desk',
  spec: {
    app: { name: 'Lane', descriptor: 'Books every load.', persona: { name: 'D', role: 'Dispatcher' } },
    entities: { shipment: {}, driver: {} },
    screens: { dock: {} },
    events: [
      { occurred_at: at(0, 0), work_id: 'L1', actor: { type: 'agent' }, autonomy_tier: 'A3', action: 'delivery', reason_summary: 'Proposed a carrier.' },
      { occurred_at: at(0, 12), work_id: 'L1', actor: { type: 'human' }, action: 'delivery', reason_summary: 'Changed the carrier.' },
      { occurred_at: at(0, 25), work_id: 'L2', actor: { type: 'human' }, action: 'delivery', reason_summary: 'Booked it by hand.' },
    ],
  },
};

/** LEDGER and FINANCIAL: a posting that cannot be unwound, and a documented way to correct it. */
const books: LabeledSpec = {
  label: 'reconciliation desk',
  spec: {
    app: { name: 'Post', descriptor: 'Closes the month.', persona: { name: 'B', role: 'Controller' } },
    entities: { account: {}, journal_entry: {} },
    screens: { balance: {} },
    events: [
      { occurred_at: at(0, 0), work_id: 'J1', actor: { type: 'agent' }, autonomy_tier: 'A3', action: 'reconciliation', policy_refs: ['aml'], reversible: false, recovery_ref: 'runbooks/reversing-entry', reason_summary: 'Posted the entry.' },
      { occurred_at: at(0, 20), work_id: 'J2', actor: { type: 'agent' }, autonomy_tier: 'A3', action: 'reconciliation', policy_refs: ['gaap'], reversible: false, recovery_ref: 'runbooks/reversing-entry', reason_summary: 'Posted the entry.' },
      { occurred_at: at(0, 40), work_id: 'J3', actor: { type: 'agent' }, autonomy_tier: 'A3', action: 'reconciliation', policy_refs: ['aml'], reversible: true, reason_summary: 'Matched a payment.' },
    ],
  },
};

/** SENTINEL and INDUSTRIAL: runs itself, and a person is in it about once in five. */
const plant: LabeledSpec = {
  label: 'plant floor monitor',
  spec: {
    app: { name: 'Line', descriptor: 'Watches the line.', persona: { name: 'P', role: 'Operator' } },
    entities: { machine: {}, shift: {} },
    screens: { throughput: {} },
    events: [
      { occurred_at: at(0, 0), work_id: 'M1', actor: { type: 'agent' }, autonomy_tier: 'A4', action: 'changeover', policy_refs: ['osha'], reason_summary: 'Ran the changeover.' },
      { occurred_at: at(0, 15), work_id: 'M2', actor: { type: 'agent' }, autonomy_tier: 'A4', action: 'changeover', reason_summary: 'Ran the changeover.' },
      { occurred_at: at(0, 30), work_id: 'M3', actor: { type: 'agent' }, autonomy_tier: 'A4', action: 'changeover', reason_summary: 'Ran the changeover.' },
      { occurred_at: at(0, 45), work_id: 'M4', actor: { type: 'agent' }, autonomy_tier: 'A4', action: 'changeover', reason_summary: 'Ran the changeover.' },
      { occurred_at: at(0, 60), work_id: 'M5', actor: { type: 'agent' }, autonomy_tier: 'A2', action: 'changeover', reason_summary: 'Stopped for the operator.', approval: { required: true, status: 'pending' } },
    ],
  },
};

/** CHRONICLE and LEGAL: every step says why, and the steps are days apart. */
const matter: LabeledSpec = {
  label: 'litigation matter log',
  spec: {
    app: { name: 'Matter', descriptor: 'Keeps the record.', persona: { name: 'C', role: 'Counsel' } },
    entities: { matter: {}, clause: {} },
    screens: { exhibit: {} },
    events: [0, 1, 2, 3].map((i) => ({
      occurred_at: at(i * 2, 0),
      work_id: `M${i}`,
      actor: { type: 'agent' },
      autonomy_tier: 'A4',
      action: 'redline',
      policy_refs: ['privilege'],
      reason_summary: 'Redlined because the clause changed.',
    })),
  },
};

const CORPUS: LabeledSpec[] = [ward, freight, books, plant, matter];

describe('the corpus really is five different businesses, not five variations of one', () => {
  /*
   * This block exists because the gate below is only as honest as its corpus. A corpus hand-tuned
   * until the gate passes is the same failure as a threshold tuned until a sample looks right, so
   * what each plan EARNS is asserted here, separately, before any distinctness is measured.
   */
  const expected: Array<[string, string, string]> = [
    ['hospital ward release', 'gate', 'clinical'],
    ['freight dispatch desk', 'companion', 'logistics'],
    ['reconciliation desk', 'ledger', 'financial'],
    ['plant floor monitor', 'sentinel', 'industrial'],
    ['litigation matter log', 'chronicle', 'legal'],
  ];

  it.each(expected)('%s earns %s / %s from its own content, stating nothing', (label, room, trade) => {
    const entry = CORPUS.find((e) => e.label === label)!;
    expect(entry.spec.app).not.toHaveProperty('attention_model');
    expect(entry.spec.app).not.toHaveProperty('register');
    expect(entry.spec.app).not.toHaveProperty('design');

    const look = resolveLook(entry.spec);
    expect(look.room).toBe(room);
    expect(look.trade).toBe(trade);
  });

  it('earns five different rooms and five different trades, so neither axis is idle', () => {
    const looks = CORPUS.map((e) => resolveLook(e.spec));
    expect(new Set(looks.map((l) => l.room)).size).toBe(CORPUS.length);
    expect(new Set(looks.map((l) => l.trade)).size).toBe(CORPUS.length);
  });

  it('never lowers the evidence bar: every signal each chosen room requires is really true', () => {
    for (const entry of CORPUS) {
      const look = resolveLook(entry.spec);
      const rule = ATTENTION_MODEL_RULES.find((r) => r.kind === look.room)!;
      const signals = computeSignals({ events: entry.spec.events as never });
      for (const req of rule.requires) {
        expect([entry.label, req.signal, signals[req.signal]]).toEqual([entry.label, req.signal, true]);
      }
    }
  });
});

describe('D8: two demos built from two different plans do not look the same', () => {
  it('clears the bar on every pair, which is the criterion this run exists to satisfy', () => {
    const failures = samenessFailures(CORPUS);
    /*
     * Asserted as the failure LIST rather than a count, so a regression prints which two plans
     * collapsed into each other and in which groups, instead of "expected 0, got 3".
     */
    expect(failures).toEqual([]);
  });

  it('produces one distinct look per plan, counted on the bytes rather than on the labels', () => {
    // Counted on resolved declarations, because two differently-named rooms that resolve to the
    // same stylesheet are the same look, and labeling is what a system under pressure would fudge.
    expect(distinctLooks(CORPUS)).toBe(CORPUS.length);
  });

  it('states the bar in terms a human can check: 4 of 6 groups', () => {
    expect(DISTINCTNESS_BAR).toBe(4);
    expect(GROUP_COUNT).toBe(Object.keys(TOKEN_GROUPS).length);
    expect(DISTINCTNESS_BAR).toBeLessThan(GROUP_COUNT);
  });
});

describe('the gate can fail, which is the only reason its passing means anything', () => {
  it('scores ZERO differing groups on the engine as it behaved before the chooser', () => {
    /*
     * `derive: false` reads claims only from what a spec STATES, which is exactly what the
     * renderer did until 5 Dec 2026. No spec in this corpus states one, and no spec in production
     * did either, so every demo fell through to the engine default and every pair differed in
     * nothing at all. This is the measurement that would have caught the original complaint.
     */
    const before = samenessFailures(CORPUS, { derive: false });
    const pairCount = (CORPUS.length * (CORPUS.length - 1)) / 2;
    expect(before).toHaveLength(pairCount);
    for (const pair of before) {
      expect(pair.groups).toEqual([]);
      expect(pair.looks).toEqual(['engine default', 'engine default']);
    }
    expect(distinctLooks(CORPUS, { derive: false })).toBe(1);
  });

  it('fails a corpus whose plans share a room, because one axis is not a different business', () => {
    /*
     * The sharper of the two failing cases. Two clinical businesses that are both gates differ
     * only in nothing; two DIFFERENT trades in the SAME room differ in type, brand and chart,
     * which is three, and the bar is four. That is the partition working as designed rather than
     * an accident: `type` is wholly the register's, `surface`/`text`/`status` are wholly the
     * room's, and `brand` and `chart` are shared. A bar of three would pass a pair of demos that
     * share their whole structure and differ only in their typefaces and accent.
     */
    const sameRoom: LabeledSpec[] = [
      ward,
      {
        label: 'permit desk, also a gate',
        spec: {
          app: { name: 'Permit', descriptor: 'Releases every permit.', persona: { name: 'A', role: 'Clerk' } },
          entities: { applicant: {}, permit: {} },
          screens: { hearing: {} },
          events: [0, 1, 2].map((i) => ({
            occurred_at: at(0, i * 10),
            work_id: `p${i}`,
            actor: { type: 'agent' },
            autonomy_tier: 'A2',
            action: 'inspection',
            policy_refs: ['ordinance'],
            reason_summary: 'Held for the clerk.',
            approval: { required: true, status: 'pending' },
          })),
        },
      },
    ];
    const looks = sameRoom.map((e) => resolveLook(e.spec));
    expect(looks.map((l) => l.room)).toEqual(['gate', 'gate']);
    expect(looks.map((l) => l.trade)).toEqual(['clinical', 'civic']);

    const failures = samenessFailures(sameRoom);
    expect(failures).toHaveLength(1);
    expect(failures[0].groups.sort()).toEqual(['brand', 'chart', 'type']);
    expect(failures[0].looks).toEqual(['gate/clinical', 'gate/civic']);
  });

  it('fails a pair where one spec earns nothing, rather than calling a gap a difference', () => {
    const nothing: LabeledSpec = { label: 'states nothing, earns nothing', spec: { app: { name: 'X' }, events: [] } };
    const failures = samenessFailures([nothing, { label: 'also nothing', spec: { app: { name: 'Y' }, events: [] } }]);
    expect(failures).toHaveLength(1);
    expect(failures[0].groups).toEqual([]);
  });
});

describe('the gate measures the renderer, not a copy of its reasoning', () => {
  /*
   * The precedence used to live inline in `demoRender.ts`. If it still did, this gate would have
   * had to reimplement it, and the copy would drift in the direction that hides the bug, because
   * whoever edits the renderer is not the person maintaining the gate. These tests pin the
   * precedence itself, so a reorder fails here rather than only in a demo nobody is looking at.
   */
  it('a stated design beats both inferred layers and drops them WHOLE, not merged', () => {
    const stated = {
      ...ward.spec,
      app: { ...ward.spec.app, design: { accent: '#123456' } },
    };
    const look = resolveLook(stated as never);
    expect(look.statedItsOwn).toBe(true);
    expect(look.trade).toBeNull();
    // One declaration, from the stated block. A merged result would carry the archetype's 28.
    expect(look.declarations).toEqual([{ property: '--accent', value: '#123456' }]);
  });

  it('a stated accent survives an inferred room, because a brand mark is not an inference', () => {
    const branded = { ...ward.spec, app: { ...ward.spec.app, accent: '#0A7D4B' } };
    const look = resolveLook(branded as never);
    expect(look.room).toBe('gate');
    expect(look.declarations.find((d) => d.property === '--accent')?.value).toBe('#0A7D4B');
    // And it changes only the accent: the rest of the room is still the room.
    expect(differingGroups(resolveLook(ward.spec).design, look.design)).toEqual(['brand']);
  });

  it('a stated claim beats a derived one on both axes', () => {
    const claimed = {
      ...ward.spec,
      app: { ...ward.spec.app, attention_model: { kind: 'chronicle' }, register: { kind: 'legal' } },
    };
    const look = resolveLook(claimed as never);
    expect(look.room).toBe('chronicle');
    expect(look.trade).toBe('legal');
  });

  it('never applies a trade on its own, because half a theme is worse than none', () => {
    /*
     * A spec that proves a trade but earns no room gets the engine's look, not the trade's seven
     * tokens over the engine's other twenty-one. The stream here is empty, so no room is reachable
     * while the nouns still prove clinical.
     */
    const roomless = { app: ward.spec.app, entities: ward.spec.entities, screens: ward.spec.screens, events: [] };
    const look = resolveLook(roomless as never);
    expect(look.room).toBeNull();
    expect(look.trade).toBeNull();
    expect(look.declarations).toEqual([]);
    expect(describeLook(look)).toBe('engine default');
  });
});
