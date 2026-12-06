/**
 * D6: make the system justify the design instead of accepting it.
 *
 * The request was "at least 25 reasons why this specific design was picked. 25 overall and 25 for
 * each page, a min of 3 for each component as a check."
 *
 * The honest part of this test file is the second describe block. A generated rationale is worth
 * exactly as much as its ability to be WRONG, so the five anti-theater rules get more tests than
 * the counting does, and every one of them is proved on a reason that a naive generator would have
 * produced. Three of them were found by running the gate against the generator's own output: it
 * reported thirteen instances of padding in code written to pass it, and each was fixed rather
 * than exempted.
 */
import { visualPlan } from '../demoVisual/visualPlan';
import {
  designRationale,
  rationaleShortfalls,
  rationaleProblems,
  rationaleDefects,
  volumeShortfalls,
  completenessShortfalls,
  quotaShortfalls,
  countsByScope,
  countsByComponent,
  ANTI_THEATER,
  EMPTY_PHRASES,
  MIN_BECAUSE,
  QUOTA_OVERALL,
  QUOTA_DRAWN_COMPONENT,
  RATIONALE_ENFORCED,
  ASKED_BUT_NOT_REACHABLE,
  type DesignRationale,
  type Reason,
} from '../demoShape/designRationale';

const at = (d: number, m: number) => new Date(Date.UTC(2026, 0, 1 + d, 0, m)).toISOString();

/** A spec with enough shape to exercise every reason class. Eight-field table, two entities. */
const rich: any = {
  app: {
    name: 'Ward', descriptor: 'Releases every discharge.',
    persona: { name: 'R', role: 'Nurse' }, clock: at(0, 60), log: 'encounter',
  },
  entities: {
    patient: {
      label: 'Patient', plural: 'Patients', status: 'status',
      columns: ['id', 'name', 'status', 'due', 'owner', 'los', 'ward'],
      fields: [
        { key: 'id', type: 'id' },
        { key: 'name', type: 'text' },
        { key: 'status', type: 'enum', labels: { held: 'Held', open: 'Open', done: 'Done' }, tones: { held: 'att', open: 'live', done: 'ok' } },
        { key: 'due', type: 'time' },
        { key: 'owner', type: 'text' },
        { key: 'los', type: 'number', unit: 'days', max: 6 },
        { key: 'target', type: 'number', unit: 'days' },
        { key: 'ward', type: 'enum', labels: { A: 'Ward A', B: 'Ward B' } },
      ],
      rows: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
        id: `p${i}`, name: `P ${i}`, status: ['held', 'open', 'done'][i % 3],
        due: at(0, i * 10), owner: 'R', los: 2 + i, target: 4, ward: i % 2 ? 'A' : 'B',
      })),
    },
    encounter: {
      label: 'Encounter', plural: 'Encounters', status: 'stage',
      columns: ['id', 'patient', 'stage', 'at'],
      fields: [
        { key: 'id', type: 'id' },
        { key: 'patient', type: 'ref', ref: 'patient' },
        { key: 'stage', type: 'enum', labels: { triage: 'Triage', care: 'Care', discharge: 'Discharge' } },
        { key: 'at', type: 'time' },
      ],
      rows: [0, 1, 2, 3, 4, 5].map((i) => ({ id: `e${i}`, patient: `p${i}`, stage: ['triage', 'care', 'discharge'][i % 3], at: at(0, i * 12) })),
    },
  },
  screens: {
    home: { type: 'home', title: 'Today' },
    patients: { type: 'table', entity: 'patient', title: 'Patients' },
    activity: { type: 'activity', title: 'Activity' },
    'who-does-what': { type: 'roster', title: 'Who does what' },
    rules: { type: 'rules', title: 'Rules' },
  },
  events: [0, 1, 2, 3, 4, 5].map((i) => ({
    id: `ev${i}`, occurred_at: at(0, i * 10), work_id: `p${i}`,
    actor: { type: i === 2 ? 'human' : 'agent' }, autonomy_tier: 'A2',
    action: 'discharge', policy_refs: ['hipaa'], reason_summary: 'Held for the charge nurse.',
    approval: { required: true, status: 'pending' }, reversible: false,
    recovery_ref: 'runbooks/readmit', evidence_refs: ['ehr/note'],
  })),
};

/** The other end of the realistic range: one entity, three fields, two events. */
const thin: any = {
  app: { name: 'Thin', descriptor: 'Books loads.', persona: { name: 'D', role: 'Dispatcher' } },
  entities: {
    shipment: {
      label: 'Shipment', plural: 'Shipments',
      columns: ['id', 'driver', 'dock'],
      fields: [{ key: 'id', type: 'id' }, { key: 'driver', type: 'text' }, { key: 'dock', type: 'text' }],
      rows: [{ id: 's1', driver: 'A', dock: '3' }, { id: 's2', driver: 'B', dock: '4' }],
    },
  },
  screens: {
    home: { type: 'home', title: 'Today' },
    shipments: { type: 'table', entity: 'shipment', title: 'Shipments' },
    activity: { type: 'activity', title: 'Activity' },
    'who-does-what': { type: 'roster', title: 'Who does what' },
    rules: { type: 'rules', title: 'Rules' },
  },
  events: [0, 1].map((i) => ({
    id: `e${i}`, occurred_at: at(0, i * 10), work_id: `s${i + 1}`,
    actor: { type: 'agent' }, autonomy_tier: 'A3', action: 'delivery', reason_summary: 'Booked it.',
  })),
};

const planFor = (spec: unknown) => visualPlan(spec as never) as never;

describe('the rationale is assembled from evidence, not written at render time', () => {
  it('survives its own five rules on both ends of the realistic range', () => {
    /*
     * The test that matters most, and the one that was hardest to pass. The gate was run against
     * the generator's own output and reported thirteen instances of padding in code written
     * specifically to satisfy it: repeated reasons across blocks, citations that resolved to
     * nothing, and two refusals of one kind sharing a sentence. Every one was a real defect in
     * the generator and every one was fixed, not exempted. If a future reason template says the
     * same thing on two components, this fails here.
     */
    for (const [label, spec] of [['rich', rich], ['thin', thin]] as const) {
      const problems = rationaleProblems(spec, planFor(spec));
      expect([label, problems]).toEqual([label, []]);
    }
  });

  it('is deterministic: the same spec gives the same reasons in the same order', () => {
    // A rationale that differs between two runs cannot be reviewed, and this is the property that
    // proves nothing here is sampled, shuffled or model-written.
    const a = designRationale(rich, planFor(rich));
    const b = designRationale(rich, planFor(rich));
    expect(a).toEqual(b);
  });

  it('records what the chooser beat, so a reason can say what was NOT picked', () => {
    const r = designRationale(rich, planFor(rich));
    const roomReason = r.reasons.find((x) => x.decision.startsWith('This demo is a'))!;
    expect(roomReason.instead_of.length).toBeGreaterThan(10);
    expect(roomReason.evidence).toContain('signals recomputed from events');
  });

  it('explains the refusals too, because not drawing something is a decision', () => {
    const plan = planFor(rich) as never as { screens: Array<{ screen: string; skipped: unknown[] }> };
    const skipped = plan.screens.flatMap((s) => s.skipped);
    expect(skipped.length).toBeGreaterThan(0);

    const r = designRationale(rich, planFor(rich));
    const refusals = r.reasons.filter((x) => x.decision.startsWith('Do NOT draw'));
    expect(refusals).toHaveLength(skipped.length);

    /*
     * Unique PER PAGE, which is the rule the gate actually enforces, not globally.
     *
     * This asserted global uniqueness until `route_map` arrived. That kind is planned once from
     * the event stream and pushed to two screens, so a spec that cannot support it is refused
     * twice for one reason, and the reason is genuinely the same: same stream, same shortfall.
     *
     * Making the two differ would have meant threading the screen name into the sentence, which
     * is the exact move the four back-filled arguments above exist as a warning against:
     * uniquifying a reason to satisfy a counter hides whether there was an argument in it. The
     * gate compares reasons within one page because that is where repetition reads as padding.
     */
    for (const screen of new Set(refusals.map((x) => x.scope))) {
      const onPage = refusals.filter((x) => x.scope === screen);
      expect(new Set(onPage.map((x) => x.because)).size).toBe(onPage.length);
    }
  });

  it('one global block refused on two pages gives the SAME reason, on purpose', () => {
    // Guards the relaxation above: it should hold because the reason is shared, not because
    // the refusals stopped being generated.
    const r = designRationale(rich, planFor(rich));
    const routes = r.reasons.filter((x) => x.component === 'route_map' && x.decision.startsWith('Do NOT draw'));
    expect(routes.length).toBeGreaterThan(1);
    expect(new Set(routes.map((x) => x.scope)).size).toBe(routes.length);
    expect(new Set(routes.map((x) => x.because)).size).toBe(1);
  });
});

describe('the five anti-theater rules each refuse a reason a naive generator would write', () => {
  const ok: Reason = {
    decision: 'Column "los" is drawn as number in days',
    because: 'For "los": it is measured in days, and it states a ceiling of 6, so it gets a '
      + 'reference line. A figure under another figure only reads as a comparison when the digits '
      + 'line up.',
    instead_of: 'proportional digits, which turn a column of numbers into ragged text',
    evidence: 'entities.patient.fields.los.type = number',
    scope: 'patients',
    component: 'table',
  };
  /*
   * `drawn` names every place these fixtures claim to be about. Rule 4 reads it, so a fixture
   * that omitted it would make every reason here a reason about a page that does not exist.
   */
  const wrap = (...reasons: Reason[]): DesignRationale => ({
    version: 1, room: 'gate', trade: 'clinical', reasons,
    drawn: ['demo', 'patients', 'patients/table', 'home', 'home/table'],
  });

  it('passes a reason that meets all five, so the rules are not simply refusing everything', () => {
    expect(rationaleShortfalls(wrap(ok))).toEqual([]);
  });

  it('rule 1 refuses a reason that rejects nothing', () => {
    const out = rationaleShortfalls(wrap({ ...ok, instead_of: '' }));
    expect(out.map((s) => s.rule)).toContain(ANTI_THEATER[0]);
  });

  it('rule 1 also refuses a reason whose rejection is just its own decision restated', () => {
    const out = rationaleShortfalls(wrap({ ...ok, instead_of: ok.decision }));
    expect(out.map((s) => s.rule)).toContain(ANTI_THEATER[0]);
  });

  it('rule 2 refuses a citation nobody can follow, and accepts each locator form', () => {
    for (const bad of ['', 'see above', 'the design', 'because of the spec']) {
      const out = rationaleShortfalls(wrap({ ...ok, evidence: bad }));
      expect([bad, out.map((s) => s.rule).includes(ANTI_THEATER[1])]).toEqual([bad, true]);
    }
    /*
     * The four forms that DO resolve, each named because the first version of this rule was a
     * heuristic that passed "version 1." and refused "no_candidate_data: no enum field".
     */
    for (const good of [
      'entities.patient.fields.due.type = time',   // a dotted spec path
      'screens["home"].entity',                    // a bracketed spec path
      'skipped for no_candidate_data: no enum field', // a closed skip reason
      'signals recomputed from events: approvals_present', // a closed signal name
      'the maximum of occurred_at across 6 events',  // a measurement
    ]) {
      const out = rationaleShortfalls(wrap({ ...ok, evidence: good }));
      expect([good, out.map((s) => s.rule).includes(ANTI_THEATER[1])]).toEqual([good, false]);
    }
  });

  it('rule 3 refuses a page that reaches its count by saying one thing twice', () => {
    const out = rationaleShortfalls(wrap(ok, { ...ok, decision: 'Column "target" is drawn as number' }));
    expect(out.map((s) => s.rule)).toContain(ANTI_THEATER[2]);
  });

  it('rule 3 is scoped PER PAGE, because the room\'s reasons honestly apply to every page', () => {
    /*
     * The scoping is the whole subtlety of this rule. The eight arguments the room makes are true
     * of every page in the demo, so forbidding repetition across scopes would forbid the truth.
     * What is forbidden is a single page padding itself, which is the cheapest way to pass a
     * quota. Same reason, two scopes: allowed. Same reason, one scope: refused.
     */
    const elsewhere: Reason = { ...ok, scope: 'home' };
    expect(rationaleShortfalls(wrap(ok, elsewhere))).toEqual([]);
  });

  it('rule 4 refuses a well-written reason about a component the plan never reached', () => {
    /*
     * The rule that was advertised and not enforced, found by a mutation pass: four of the five
     * were checked and `ANTI_THEATER[3]` appeared in no code path. It needs the plan, which is
     * why it is the only one that reads `drawn` rather than the reason alone, and why it was the
     * easy one to leave out. A reason about an invisible component passes every other rule,
     * because every other rule asks whether the sentence is good and this one asks whether its
     * subject exists.
     */
    const ghost: Reason = { ...ok, scope: 'invoices', component: 'funnel' };
    const out = rationaleShortfalls(wrap(ghost));
    expect(out.map((s) => s.rule)).toContain(ANTI_THEATER[3]);
    expect(out.some((s) => s.detail.includes('invoices/funnel'))).toBe(true);
  });

  it('rule 4 allows a reason about a REFUSAL, because not drawing something is a decision', () => {
    const refusal: Reason = { ...ok, scope: 'patients', component: 'funnel' };
    expect(rationaleShortfalls({ ...wrap(refusal), drawn: ['patients', 'patients/funnel'] })).toEqual([]);
  });

  it('rule 5 refuses every empty phrase, including inside the rejection', () => {
    for (const phrase of EMPTY_PHRASES) {
      const inBecause = rationaleShortfalls(wrap({
        ...ok,
        because: `This column is ${phrase} and that is the whole argument for it being this way.`,
      }));
      expect([phrase, inBecause.map((s) => s.rule).includes(ANTI_THEATER[4])]).toEqual([phrase, true]);

      const inRejection = rationaleShortfalls(wrap({ ...ok, instead_of: `something less ${phrase}` }));
      expect([phrase, inRejection.map((s) => s.rule).includes(ANTI_THEATER[4])]).toEqual([phrase, true]);
    }
  });

  it('rule 5 refuses a reason too short to carry a clause', () => {
    const out = rationaleShortfalls(wrap({ ...ok, because: 'It reads better.' }));
    expect(out.map((s) => s.rule)).toContain(ANTI_THEATER[4]);
    expect('It reads better.'.length).toBeLessThan(MIN_BECAUSE);
  });

  it('names exactly five rules, so a sixth cannot be added without saying so', () => {
    expect(ANTI_THEATER).toHaveLength(5);
    expect(new Set(ANTI_THEATER).size).toBe(5);
  });
});

describe('the quota, and the three numbers it honestly cannot reach', () => {
  it('meets 25 overall on a thin spec as well as a rich one', () => {
    expect(designRationale(rich, planFor(rich)).reasons.length).toBeGreaterThanOrEqual(QUOTA_OVERALL);
    expect(designRationale(thin, planFor(thin)).reasons.length).toBeGreaterThanOrEqual(QUOTA_OVERALL);
  });

  it('fails a demo that falls short of 25 overall', () => {
    const r = designRationale(rich, planFor(rich));
    const trimmed: DesignRationale = { ...r, reasons: r.reasons.slice(0, 10) };
    const out = quotaShortfalls(trimmed, planFor(rich), rich);
    expect(out.some((s) => s.rule.includes('25 reasons'))).toBe(true);
  });

  it('gives at least three reasons for every component it actually draws', () => {
    const r = designRationale(rich, planFor(rich));
    const plan = planFor(rich) as never as { screens: Array<{ screen: string; blocks: Array<{ kind: string }> }> };
    const counts = countsByComponent(r);
    for (const s of plan.screens) {
      for (const b of s.blocks) {
        expect([`${s.screen}/${b.kind}`, counts[`${s.screen}/${b.kind}`] >= QUOTA_DRAWN_COMPONENT])
          .toEqual([`${s.screen}/${b.kind}`, true]);
      }
    }
  });

  it('justifies EVERY column on a data page, which is what replaced the per-page count', () => {
    /*
     * The substantive trade in this gate. 25 per data page is not reachable (measured: 12 on an
     * eight-field table, 6 on a three-field one) because a data page's decisions ARE its columns,
     * so the count is a function of how many fields the business declared and a quota of 25 would
     * fail a simple business for being simple.
     *
     * Completeness replaces it, and is stronger in the way that matters: a count can be padded and
     * this cannot. It also scales with the spec, so a richer business owes more explanation.
     */
    const r = designRationale(rich, planFor(rich));
    const onPage = r.reasons.filter((x) => x.scope === 'patients').map((x) => x.decision);
    for (const field of rich.entities.patient.fields) {
      expect([field.key, onPage.some((d) => d.includes(`"${field.key}"`))]).toEqual([field.key, true]);
    }
  });

  it('fails a data page that draws a column and never explains it', () => {
    const r = designRationale(rich, planFor(rich));
    const withoutLos: DesignRationale = {
      ...r,
      reasons: r.reasons.filter((x) => !x.decision.includes('"los"')),
    };
    const out = quotaShortfalls(withoutLos, planFor(rich), rich);
    expect(out.some((s) => s.detail.includes('"los"'))).toBe(true);
  });

  it('records both unreachable numbers in the code, so the gap is not quietly dropped', () => {
    /*
     * Measured 5 Dec 2026, every reason passing all five rules so none of it is inflated:
     *
     *   | asked                         | rich | thin |
     *   | 25 per data page              |  12  |   6  |
     *   | 12 on who-does-what           |   4  |   4  |
     *   | 12 on rules                   |   1  |   1  |
     *
     * `who-does-what` draws one block and `rules` draws none, so reaching 12 would mean 8 and 11
     * invented reasons, which rule 3 refuses. This assertion exists so that the gap lives in the
     * code rather than only in a commit message, and so that raising the real numbers later is a
     * visible change rather than a quiet one.
     */
    expect(ASKED_BUT_NOT_REACHABLE).toEqual({ per_data_page: 25, per_trust_screen: 12 });

    const scopes = countsByScope(designRationale(rich, planFor(rich)));
    expect(scopes.patients).toBeLessThan(ASKED_BUT_NOT_REACHABLE.per_data_page);
    expect(scopes['who-does-what']).toBeLessThan(ASKED_BUT_NOT_REACHABLE.per_trust_screen);
  });
});

describe('the gate fails the build and never a client\'s demo', () => {
  it('is on, and the kill switch is a constant somebody has to flip deliberately', () => {
    // Asserted so that a flip is a test failure and therefore a conversation, rather than a
    // silently disabled gate nobody notices until a demo ships unjustified.
    expect(RATIONALE_ENFORCED).toBe(true);
  });

  it('returns problems rather than throwing, so a caller decides what to do about them', () => {
    /*
     * The shape IS the policy. `rationaleProblems` cannot fail a render because it does not throw
     * and it does not touch the HTML; a caller on the build path treats a non-empty array as a
     * failure, and the render path never calls it at all. That is Ali's decision of 5 Dec: a
     * rationale is a promise we make to ourselves about how we build, and breaking a client's live
     * link to enforce our own promise would be charging them for our standards.
     */
    const broken: any = { app: { name: 'X' }, entities: {}, screens: {}, events: [] };
    expect(() => rationaleProblems(broken, planFor(broken))).not.toThrow();
    expect(Array.isArray(rationaleProblems(broken, planFor(broken)))).toBe(true);
  });

  it('says so about a spec with nothing in it, rather than passing it', () => {
    const empty: any = { app: { name: 'X' }, entities: {}, screens: {}, events: [] };
    const out = rationaleProblems(empty, planFor(empty));
    expect(out.length).toBeGreaterThan(0);
    expect(out.some((s) => s.rule.includes('25 reasons'))).toBe(true);
  });
});

/**
 * The split between the two bars, and the measurement that forced it.
 *
 * Wiring the gate into `connectedDemoStore` refused 27 existing tests at once. One of them was not
 * a shape double: it was a spec the REAL generator produced from a one-table data model, and it
 * scored TEN reasons against a floor of 25. Not because the engine went quiet, but because a
 * one-table business has one screen and a handful of columns, so there were ten decisions and the
 * engine explained all ten.
 *
 * So a volume floor cannot gate a write. It would refuse to generate a demo for a simple business
 * BECAUSE it is simple, which is the same mistake the per-page count was dropped for one level up.
 * The counts stay here, against fixtures that do not change, where they measure OUR capacity to
 * argue; the write path is held to the rules that ask for a constant share of the work instead.
 */
describe('two bars, because a count measures the spec and completeness measures us', () => {
  const sparse: any = {
    app: { name: 'One Table', descriptor: 'A single list.', persona: { name: 'Dana', role: 'Operator' } },
    entities: {
      row: {
        label: 'Row',
        plural: 'Rows',
        fields: [{ key: 'office', label: 'Office', type: 'text' }],
        rows: [{ id: 'r1', office: 'Riverside' }],
      },
    },
    screens: { list: { type: 'table', title: 'Rows', entity: 'row' } },
    events: [],
  };

  it('the sparse spec really is below the count, so this is not a straw man', () => {
    expect(designRationale(sparse, planFor(sparse)).reasons.length).toBeLessThan(QUOTA_OVERALL);
  });

  it('the full bar refuses it and the write-path bar does not', () => {
    expect(rationaleProblems(sparse, planFor(sparse)).length).toBeGreaterThan(0);
    expect(rationaleDefects(sparse, planFor(sparse))).toEqual([]);
  });

  it('every volume shortfall is a count and no completeness shortfall is', () => {
    /*
     * The partition stated as a property rather than a list, so a rule added to the wrong half
     * fails here. A volume rule says "at least N"; a completeness rule says "every X".
     */
    const r = designRationale(sparse, planFor(sparse));
    for (const s of volumeShortfalls(r, planFor(sparse))) expect(s.rule).toMatch(/at least \d+/);
    for (const s of completenessShortfalls(r, planFor(sparse), sparse)) expect(s.rule).toMatch(/^every /);
  });

  it('the write-path bar still refuses theater, which is the half that is our fault', () => {
    const r = designRationale(sparse, planFor(sparse));
    const padded = {
      ...r,
      reasons: [...r.reasons, { ...r.reasons[0], decision: 'A second decision', because: 'Because it is modern and clean.' }],
    };
    expect(rationaleShortfalls(padded).length).toBeGreaterThan(0);
  });

  it('the write-path bar refuses a column the page draws and never explains', () => {
    /*
     * The one completeness rule that scales with the spec rather than the plan, and the reason it
     * can gate a write at any size: one column, one explanation, whether there is one column or
     * fifty.
     */
    const r = designRationale(sparse, planFor(sparse));
    const silent = { ...r, reasons: r.reasons.filter((x) => !x.decision.includes('"office"')) };
    const out = completenessShortfalls(silent, planFor(sparse), sparse);
    expect(out.some((p) => p.detail.includes('"office"'))).toBe(true);
  });
});

/**
 * SAME KIND, DIFFERENT SUBJECT: the case that refused two real client demos on 2026-12-05.
 *
 * A page is allowed to draw three funnels, one over approvals, one over audit events and one over
 * validation checks. Those are three decisions. The generator described all three with one
 * sentence about funnels in general, so rule 3 saw one reason given three times and refused the
 * build. The rule was right and the generator was wrong, which is the only reading under which
 * the fix is to say more rather than to check less.
 *
 * Two defects hid behind the one symptom, and the tests below separate them:
 *
 *   1. a per-kind argument reused across blocks of that kind, where the SUBJECT differs,
 *   2. four of the ten kinds `visualPlan` emits having no argument at all, falling through to
 *      "This block answers the question the page asks in one read rather than in a scan" -
 *      a sentence true of every block ever drawn, and therefore an argument for none of them.
 *
 * Fixing only the first would have left the filler in place behind a uniquified wrapper, which is
 * why the second is tested on its own terms rather than through the repetition rule.
 */
describe('a page may draw the same kind twice, and must argue each one separately', () => {
  const FILLER = 'This block answers the question the page asks in one read rather than in a scan.';

  /*
   * A fixture that actually reaches the case, which `rich` does not.
   *
   * A `home` screen draws status pills and a timeline for the first entity carrying a status
   * column, then one funnel for each entity after it. `rich` has two entities, so it draws a
   * single funnel and never meets the collision. The live client demo had seven, and drew three.
   *
   * Built as its own fixture rather than by adding entities to `rich`, because `rich` is the
   * upper end of the quota measurements further up this file and moving it would quietly move
   * those numbers too.
   */
  /*
   * A funnel is planned only for an entity that is a CHILD of the work entity and whose stage
   * counts actually narrow (`planFunnel` in visualPlan). So each of these carries a ref to
   * `packet` and a 3/2/1 split, which is what makes the planner draw three funnels on one page
   * rather than skipping them, and therefore what makes this suite exercise the live case.
   */
  const statusEntity = (key: string, label: string, pluralLabel: string) => ({
    label,
    plural: pluralLabel,
    status: 'status',
    columns: ['id', 'packet', 'status', 'at'],
    fields: [
      { key: 'id', type: 'id' },
      { key: 'packet', type: 'ref', ref: 'packet' },
      { key: 'status', type: 'enum', labels: { held: 'Held', open: 'Open', done: 'Done' } },
      { key: 'at', type: 'time' },
    ],
    // 3 held, 2 open, 1 done: three stages that narrow, which is the shape a funnel claims.
    rows: ['held', 'held', 'held', 'open', 'open', 'done'].map((status, i) => ({
      id: `${key}${i}`, packet: `packet${i % 3}`, status, at: at(0, i * 7),
    })),
  });

  /** The work entity the three above are children of. Its own rows carry no stage enum. */
  const workEntity = {
    label: 'Packet',
    plural: 'Packets',
    columns: ['id', 'at'],
    fields: [{ key: 'id', type: 'id' }, { key: 'at', type: 'time' }],
    rows: [0, 1, 2].map((i) => ({ id: `packet${i}`, at: at(0, i * 11) })),
  };

  const sameKindTwice: any = {
    app: { name: 'Route', descriptor: 'Routes every packet.', persona: { name: 'J', role: 'Controller' } },
    entities: {
      packet: workEntity,
      approval: statusEntity('approval', 'Approval', 'Approvals'),
      audit: statusEntity('audit', 'Audit entry', 'Audit entries'),
      check: statusEntity('check', 'Check', 'Checks'),
    },
    screens: { home: { type: 'home', title: 'Today' } },
    events: [0, 1, 2, 3].map((i) => ({
      id: `ev${i}`, occurred_at: at(0, i * 10), work_id: `p${i}`,
      actor: { type: 'agent' }, autonomy_tier: 'A2', action: 'route',
      policy_refs: ['sox'], reason_summary: 'Held for the controller.',
      approval: { required: true, status: 'pending' }, reversible: false,
      recovery_ref: 'runbooks/requeue', evidence_refs: ['log/line'],
    })),
  };

  const blocksOn = (page: string) => {
    const plan = visualPlan(sameKindTwice as never) as unknown as {
      screens: { screen: string; blocks: { kind: string; entity?: string | null }[] }[];
    };
    return plan.screens.find((s) => s.screen === page)?.blocks ?? [];
  };

  it('the fixture really does draw one kind more than once, or this suite proves nothing', () => {
    /*
     * The guard on the guard. If `visualPlan` ever stops emitting a repeated kind on this page,
     * every assertion below would pass by never meeting the case, and the regression would be
     * silent. So the precondition is asserted rather than assumed.
     */
    const byKind = new Map<string, number>();
    for (const b of blocksOn('home')) byKind.set(b.kind, (byKind.get(b.kind) || 0) + 1);
    const repeated = [...byKind.entries()].filter(([, n]) => n > 1);
    expect(repeated.length).toBeGreaterThan(0);
    // and the repeated blocks are over DIFFERENT subjects, which is what makes them real decisions
    const funnels = blocksOn('home').filter((b) => b.kind === 'funnel');
    expect(funnels.length).toBeGreaterThan(1);
    expect(new Set(funnels.map((b) => b.entity)).size).toBe(funnels.length);
  });

  it('two blocks of one kind over different subjects are two reasons, not one repeated', () => {
    const r = designRationale(sameKindTwice as never, planFor(sameKindTwice)) as DesignRationale;
    const repeats = rationaleShortfalls(r).filter((s) => s.rule === ANTI_THEATER[2]);
    expect(repeats).toEqual([]);
  });

  it('names the subject in the reason, not only in the decision line', () => {
    const r = designRationale(sameKindTwice as never, planFor(sameKindTwice)) as DesignRationale;
    const drawReasons = r.reasons.filter((x: Reason) => x.decision.startsWith('Draw a '));
    expect(drawReasons.length).toBeGreaterThan(0);
    // Every drawn-block argument says what it is about, which is what makes two of them differ.
    for (const x of drawReasons) expect(x.because).toMatch(/^Over .+, /);
  });

  it('no reason anywhere falls back to the sentence that argues for nothing', () => {
    for (const spec of [rich, thin, sameKindTwice]) {
      const r = designRationale(spec as never, planFor(spec)) as DesignRationale;
      expect(r.reasons.filter((x: Reason) => x.because.includes(FILLER))).toEqual([]);
    }
  });

  it('no two reasons on one page share a because, on either end of the range', () => {
    // The property the repetition rule enforces, asserted directly so a failure names the page.
    for (const spec of [rich, thin, sameKindTwice]) {
      const r = designRationale(spec as never, planFor(spec)) as DesignRationale;
      const seen = new Map<string, Set<string>>();
      for (const x of r.reasons) {
        if (!seen.has(x.scope)) seen.set(x.scope, new Set());
        const inScope = seen.get(x.scope)!;
        expect({ page: x.scope, decision: x.decision, repeated: inScope.has(x.because) })
          .toEqual({ page: x.scope, decision: x.decision, repeated: false });
        inScope.add(x.because);
      }
    }
  });

  it('every kind the planner can draw has a real argument behind it', () => {
    /*
     * The class, not the instance. Four kinds shipped with no argument; this fails the day a
     * fifth is added the same way, which is the only way this defect returns. It reads the kinds
     * off the plans rather than off a list, so a new kind cannot be added to one and not the
     * other.
     */
    const drawn = new Set<string>();
    for (const spec of [rich, thin, sameKindTwice]) {
      const plan = visualPlan(spec as never) as unknown as { screens: { blocks: { kind: string }[] }[] };
      for (const s of plan.screens) for (const b of s.blocks) drawn.add(b.kind);
    }
    expect(drawn.size).toBeGreaterThan(3);

    for (const spec of [rich, thin, sameKindTwice]) {
      const r = designRationale(spec as never, planFor(spec)) as DesignRationale;
      for (const x of r.reasons) {
        if (!x.decision.startsWith('Draw a ')) continue;
        expect({ decision: x.decision, filler: x.because.includes(FILLER) })
          .toEqual({ decision: x.decision, filler: false });
      }
    }
  });
});
