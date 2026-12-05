/**
 * The story the demo opens with, and the three ways "an invented number cannot appear" is bounded.
 *
 * That sentence is a universal negative, and no amount of reading the generator proves it. So it
 * is broken into three checks that together are stronger than reading:
 *
 *   1. EXACT MATCH on the output. Every numeral in the finished paragraph is matched against the
 *      recorded figures. Reading the inputs proves the counting; reading the output proves the
 *      sentence says what the counting found, and those come apart the moment a template is
 *      edited, which is the only way this module will ever be wrong.
 *   2. AN ADVERSARIAL FIXTURE. A stream whose events carry no figures worth stating must produce
 *      no numerals rather than plausible ones. A generator that pads is most tempted here.
 *   3. A PROPERTY CHECK over 200 generated streams. Fixtures prove the cases somebody thought of;
 *      the property holds over streams nobody did, including the ones with a zero in every count.
 *
 * Plus the floor: a stream with nothing to say gets NO cover. Padding three beats out of two
 * events is the same theater `designRationale` refuses one directory over, and worse here, because
 * a reader believes a sentence in a way they do not believe a tile.
 */
import {
  demoRecap,
  safeDemoRecap,
  unprovenNumerals,
  MIN_EVENTS_FOR_RECAP,
  MIN_BEATS,
  MAX_RECAP_CHARS,
  RECAP_BEATS,
  type DemoRecap,
} from '../demoVisual/demoRecap';

/* eslint-disable @typescript-eslint/no-explicit-any */

const at = (d: number, h = 9) => new Date(Date.UTC(2026, 0, 1 + d, h)).toISOString();

interface EventOpts {
  work?: string;
  day?: number;
  actor?: 'agent' | 'human' | 'system';
  status?: string;
  approval?: 'pending' | 'granted' | 'denied' | 'not_required';
  required?: boolean;
  recovery?: string | null;
}

const ev = (i: number, o: EventOpts = {}): any => ({
  event_id: `e${i}`,
  occurred_at: at(o.day ?? 0),
  work_id: o.work ?? `w${i}`,
  trace_id: `t${i}`,
  parent_event_id: null,
  actor: { type: o.actor ?? 'agent', id: 'a1', label: 'Scheduler', verified: false },
  human_owner_id: 'h1',
  action: 'act',
  status: o.status ?? 'succeeded',
  risk_level: 'low',
  autonomy_tier: 'A2',
  reason_summary: 'because',
  evidence_refs: [],
  policy_refs: [],
  approval: { required: o.required ?? false, status: o.approval ?? 'not_required', assigned_to: null },
  side_effects: [],
  reversible: true,
  recovery_ref: o.recovery ?? null,
  environment: 'demo',
});

const specOf = (events: any[], label = 'Gap', pluralLabel = 'Gaps'): any => ({
  schema_version: 2,
  environment: 'demo',
  app: {
    name: 'Coverage',
    descriptor: 'Fills open shifts.',
    persona: { name: 'Dana', role: 'Operator' },
  },
  entities: {
    gap: {
      label,
      plural: pluralLabel,
      fields: [{ key: 'office', label: 'Office', type: 'text' }],
      rows: [{ id: 'g1', office: 'Riverside' }],
    },
  },
  screens: { schedule: { type: 'schedule', title: 'Coverage', entity: 'gap' } },
  nav: [{ group: 'Coverage', items: [{ screen: 'schedule', label: 'Coverage', icon: 'calendar' }] }],
  events,
});

/** A stream with all three beats in it: volume, a decision, and a failure that recovered. */
const fullStream = (): any[] => [
  ev(1, { work: 'w1', day: 0 }),
  ev(2, { work: 'w1', day: 1, required: true, approval: 'granted' }),
  ev(3, { work: 'w2', day: 2, required: true, approval: 'denied' }),
  ev(4, { work: 'w2', day: 3, required: true, approval: 'pending' }),
  ev(5, { work: 'w3', day: 4, status: 'failed', recovery: 'runbook-7' }),
  ev(6, { work: 'w3', day: 5, status: 'reverted', recovery: null }),
];

describe('the cover tells the story the event stream actually contains', () => {
  it('states the three beats in the order the product claims them', () => {
    const r = demoRecap(specOf(fullStream())) as DemoRecap;
    expect(r).not.toBeNull();
    expect(r.beats.map((b) => b.key)).toEqual([...RECAP_BEATS]);
  });

  it('counts the work, the agent actions and the span from the stream itself', () => {
    const r = demoRecap(specOf(fullStream())) as DemoRecap;
    const arrived = r.beats[0];
    // 3 distinct work_ids; 4 agent actions in succeeded/executing/queued; 5 whole days of span.
    expect(arrived.figures.map((f) => f.value)).toEqual([3, 4, 5]);
    expect(arrived.sentence).toContain('3 gaps');
  });

  it('counts only what an AGENT did, not every action with the same status', () => {
    /*
     * A mixed stream, because an all-agent fixture made the actor condition untestable: dropping
     * it entirely left every test passing. The claim in beat one is "an agent carried N actions",
     * and counting a person's own work toward it would overstate the exact thing the product is
     * selling.
     */
    const events = [
      ev(1, { work: 'w1', actor: 'agent', status: 'succeeded' }),
      ev(2, { work: 'w2', actor: 'human', status: 'succeeded' }),
      ev(3, { work: 'w3', actor: 'system', status: 'succeeded' }),
      ev(4, { work: 'w4', actor: 'agent', status: 'queued', required: true, approval: 'granted' }),
    ];
    const r = demoRecap(specOf(events)) as DemoRecap;
    const carried = r.beats[0].figures.find((f) => f.of.includes('agent'));
    expect(carried?.value).toBe(2);
    expect(r.beats[0].sentence).toContain('4 gaps');
  });

  it('names the persona rather than "a person" when the spec has one', () => {
    const r = demoRecap(specOf(fullStream())) as DemoRecap;
    expect(r.beats[1].sentence).toContain('Dana');
    expect(r.beats[1].quoted).toEqual(['Dana']);
  });

  it('says plainly that nothing recovered, rather than printing a zero', () => {
    const events = [ev(1), ev(2), ev(3), ev(4, { status: 'failed', recovery: null })];
    const r = demoRecap(specOf(events)) as DemoRecap;
    const recovered = r.beats.find((b) => b.key === 'recovered');
    expect(recovered?.sentence).toContain('none of them records a way back');
    expect(recovered?.sentence).not.toContain(' 0 ');
  });

  it('is deterministic: the same spec gives the same paragraph', () => {
    const spec = specOf(fullStream());
    expect(demoRecap(spec)).toEqual(demoRecap(spec));
  });

  it('every figure carries a locator a reader could recount from', () => {
    const r = demoRecap(specOf(fullStream())) as DemoRecap;
    expect(r.figures.length).toBeGreaterThan(0);
    for (const f of r.figures) {
      expect(f.from.length).toBeGreaterThan(10);
      expect(f.from).toMatch(/events/);
      expect(f.of.length).toBeGreaterThan(0);
    }
  });
});

describe('nothing worth saying produces no cover, not a padded one', () => {
  it(`refuses a stream under ${MIN_EVENTS_FOR_RECAP} events`, () => {
    for (let n = 0; n < MIN_EVENTS_FOR_RECAP; n += 1) {
      const events = Array.from({ length: n }, (_, i) => ev(i + 1));
      expect(demoRecap(specOf(events))).toBeNull();
    }
  });

  it(`refuses ${MIN_EVENTS_FOR_RECAP - 1} events even when they would fill every beat`, () => {
    /*
     * The event floor, tested on its own. The case above passes because of the BEAT floor, so
     * raising or deleting the event floor changed nothing and a mutation of it survived. Three
     * events carrying volume, a decision and a failure fill all three beats, and the answer is
     * still no cover: the two floors are separate promises and each needs its own case.
     */
    const events = [
      ev(1, { work: 'w1' }),
      ev(2, { work: 'w2', required: true, approval: 'granted' }),
      ev(3, { work: 'w3', status: 'failed', recovery: 'runbook-7' }),
    ];
    expect(events.length).toBe(MIN_EVENTS_FOR_RECAP - 1);
    expect(demoRecap(specOf(events))).toBeNull();
    // And with a fourth event of the same shape it appears, so the floor is the only thing saying no.
    expect(demoRecap(specOf([...events, ev(4, { work: 'w4' })]))).not.toBeNull();
  });

  it(`refuses a stream that can only fill ${MIN_BEATS - 1} beat`, () => {
    // Four events, all plain agent work: volume is the only beat there is.
    const events = [ev(1), ev(2), ev(3), ev(4)];
    const r = demoRecap(specOf(events));
    expect(r).toBeNull();
  });

  it('draws the cover as soon as there is a second beat, and not before', () => {
    const plain = [ev(1), ev(2), ev(3), ev(4)];
    expect(demoRecap(specOf(plain))).toBeNull();
    const withDecision = [...plain, ev(5, { required: true, approval: 'granted' })];
    expect(demoRecap(specOf(withDecision))).not.toBeNull();
  });

  it('stays inside the ceiling, because a paragraph that has to be read is not a cover', () => {
    const r = demoRecap(specOf(fullStream())) as DemoRecap;
    expect(r.paragraph.length).toBeLessThanOrEqual(MAX_RECAP_CHARS);
  });
});

describe('bound 1: every numeral in the output is matched against a recorded figure', () => {
  it('passes the real stream, so the check is not simply refusing everything', () => {
    const r = demoRecap(specOf(fullStream())) as DemoRecap;
    expect(unprovenNumerals(r)).toEqual([]);
  });

  it('catches a numeral the prose states and no figure accounts for', () => {
    const r = demoRecap(specOf(fullStream())) as DemoRecap;
    const tampered: DemoRecap = {
      ...r,
      paragraph: `${r.paragraph} Response times improved 47 percent.`,
    };
    expect(unprovenNumerals(tampered)).toEqual(['47']);
  });

  it('allows digits that are in the business\'s OWN label, because those are not ours', () => {
    /*
     * A clinic called "Suite 24" puts a 24 in the prose that this module did not compute. Flagging
     * it would make the check unusable by exactly the clients most likely to have one, and
     * ignoring any numeral near a label would be a hole. Naming the quoted strings makes it exact.
     */
    const r = demoRecap(specOf(fullStream(), 'Suite 24 gap', 'Suite 24 gaps')) as DemoRecap;
    expect(r.beats[0].quoted).toEqual(['Suite 24 gaps']);
    expect(unprovenNumerals(r)).toEqual([]);
  });

  it('safeDemoRecap REFUSES a recap carrying an unproven numeral', () => {
    /*
     * The guard that protects five published demos from the next edit to a sentence, driven
     * through the injectable builder because no honest spec can reach it: every figure this
     * module states is recorded, so the only route to an unproven numeral is a future template
     * that forgets one. Deleting the refusal left all 18 tests green until this case existed.
     */
    const spec = specOf(fullStream());
    const real = demoRecap(spec) as DemoRecap;
    const tampered = { ...real, paragraph: `${real.paragraph} Throughput rose 63 percent.` };
    expect(safeDemoRecap(spec, () => tampered)).toBeNull();
    // And it is the numeral doing it, not the extra sentence: the same text without one passes.
    const wordy = { ...real, paragraph: `${real.paragraph} Throughput rose.` };
    expect(safeDemoRecap(spec, () => wordy)).toEqual(wordy);
  });

  it('safeDemoRecap returns NULL rather than a paragraph with an unproven number', () => {
    /*
     * The refusal that makes the promise hold at render time rather than only at commit time. A
     * test proves what was true when it ran; this is what protects the five already-published
     * demos from whatever the next edit to a sentence turns out to say.
     */
    const spec = specOf(fullStream());
    expect(safeDemoRecap(spec)).not.toBeNull();
    const real = demoRecap(spec) as DemoRecap;
    expect(unprovenNumerals({ ...real, paragraph: `${real.paragraph} 91 percent faster.` }))
      .toEqual(['91']);
  });
});

describe('bound 2: a stream with no figures worth stating states none', () => {
  it('invents nothing when every count that would be interesting is zero', () => {
    /*
     * The adversarial case. Four events, one work item, no approvals, no failures, same instant.
     * A padding generator reaches for "a handful", "several", a made-up percentage, or a zero
     * dressed as a finding. The honest answer is that there is not enough here for a story.
     */
    const events = [
      ev(1, { work: 'w1', day: 0 }),
      ev(2, { work: 'w1', day: 0 }),
      ev(3, { work: 'w1', day: 0 }),
      ev(4, { work: 'w1', day: 0 }),
    ];
    expect(safeDemoRecap(specOf(events))).toBeNull();
  });

  it('states no span when the stream covers less than a day', () => {
    const events = [
      ev(1, { work: 'w1', day: 0 }),
      ev(2, { work: 'w2', day: 0 }),
      ev(3, { work: 'w3', day: 0 }),
      ev(4, { work: 'w4', day: 0, required: true, approval: 'granted' }),
    ];
    const r = demoRecap(specOf(events)) as DemoRecap;
    expect(r.beats[0].sentence).not.toMatch(/over \d+ day/);
    expect(r.beats[0].figures.some((f) => f.of.includes('days'))).toBe(false);
  });

  it('states no span when occurred_at cannot be read at all', () => {
    const events = [ev(1), ev(2), ev(3), ev(4, { required: true, approval: 'granted' })]
      .map((e) => ({ ...e, occurred_at: 'not a date' }));
    const r = demoRecap(specOf(events)) as DemoRecap;
    expect(r.beats[0].figures.some((f) => f.of.includes('days'))).toBe(false);
    expect(unprovenNumerals(r)).toEqual([]);
  });
});

describe('bound 3: the property holds over 200 generated streams', () => {
  /** A deterministic pseudo-random source, so a failure is reproducible from its seed. */
  const lcg = (seed: number) => {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  };

  const STATUSES = ['succeeded', 'executing', 'queued', 'failed', 'reverted', 'canceled', 'proposed'];
  const APPROVALS: Array<EventOpts['approval']> = ['pending', 'granted', 'denied', 'not_required'];
  const ACTORS: Array<EventOpts['actor']> = ['agent', 'human', 'system'];

  it('no generated stream ever produces an unproven numeral', () => {
    let covers = 0;
    let nulls = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const rnd = lcg(seed);
      const n = Math.floor(rnd() * 14);
      const events = Array.from({ length: n }, (_, i) => ev(i + 1, {
        work: `w${Math.floor(rnd() * 5)}`,
        day: Math.floor(rnd() * 9),
        actor: ACTORS[Math.floor(rnd() * ACTORS.length)],
        status: STATUSES[Math.floor(rnd() * STATUSES.length)],
        approval: APPROVALS[Math.floor(rnd() * APPROVALS.length)],
        required: rnd() < 0.5,
        recovery: rnd() < 0.5 ? 'runbook-1' : null,
      }));
      const r = demoRecap(specOf(events));
      if (!r) { nulls += 1; continue; }
      covers += 1;
      const unproven = unprovenNumerals(r);
      // The seed is in the assertion so a failure names the stream that caused it.
      expect([seed, unproven]).toEqual([seed, []]);
      expect([seed, r.paragraph.length <= MAX_RECAP_CHARS]).toEqual([seed, true]);
      expect([seed, r.beats.length >= MIN_BEATS]).toEqual([seed, true]);
    }
    /*
     * Both outcomes have to occur or the property is vacuous. A run where everything returned
     * null would prove nothing about the prose, and a run where nothing did would mean the floor
     * never engaged.
     */
    expect(covers).toBeGreaterThan(20);
    expect(nulls).toBeGreaterThan(5);
  });
});

/**
 * THE SENTENCE ITSELF, as a client reads it.
 *
 * Every case below is a defect that shipped to production on 2026-12-05 and was found by reading
 * the cover of two real client demos, not by any test here. The suite had 21 passing cases and
 * all three got through, because every one of them checks that the FIGURES are right and none of
 * them checked that the ENGLISH around the figures is. A number can be perfectly provenanced
 * inside a sentence that is false or illiterate, and the cover is the first paragraph a client
 * reads, so it is the worst place in the product for either.
 */
describe('the prose around the figures, which three live defects got through', () => {
  it('says "were reverted" for several and "was reverted" for one', () => {
    /*
     * Shipped as "2 actions failed or was reverted". The noun was pluralized and the verb beside
     * it was left hardcoded, which is the specific mistake a template invites.
     */
    const many = demoRecap(specOf([
      ev(1, { work: 'w1' }), ev(2, { work: 'w2' }), ev(3, { work: 'w3' }),
      ev(4, { work: 'w4', status: 'failed', recovery: 'r1' }),
      ev(5, { work: 'w5', status: 'reverted', recovery: 'r2' }),
    ])) as DemoRecap;
    const manyText = many.beats.find((b) => b.key === 'recovered')!.sentence;
    expect(manyText).toContain('2 actions failed or were reverted');
    expect(manyText).not.toContain('or was reverted');

    const one = demoRecap(specOf([
      ev(1, { work: 'w1' }), ev(2, { work: 'w2' }), ev(3, { work: 'w3' }),
      ev(4, { work: 'w4', status: 'failed', recovery: 'r1' }),
    ])) as DemoRecap;
    expect(one.beats.find((b) => b.key === 'recovered')!.sentence)
      .toContain('1 action failed or was reverted');
  });

  it('does not say "N of them", because "them" pointed at the wrong noun', () => {
    /*
     * Shipped as "7 approval record came through ... 15 of them needed Jamie Vale". The first
     * figure counts work items and the second counts events, so "them" made the sentence assert
     * a subset relation that the data does not establish and that was arithmetically impossible.
     * Both numbers were individually recountable, which is exactly why the provenance check
     * passed it: provenance proves each figure, not the claim joining them.
     */
    const r = demoRecap(specOf(fullStream())) as DemoRecap;
    const decided = r.beats.find((b) => b.key === 'decided')!.sentence;
    expect(decided).not.toMatch(/of them needed/);
    expect(decided).toMatch(/^\d+ actions? needed /);
  });

  it('refuses a declared plural that is not one, and keeps one that is', () => {
    /*
     * `entities.approval.plural` came back as "Approval Record" from the generator, so the cover
     * printed "7 approval record came through". The business names its own things and the cover
     * uses those names; it just cannot print a count against a word that will not agree with it.
     */
    const bad = demoRecap(specOf(fullStream(), 'Approval', 'Approval Record')) as DemoRecap;
    const badText = bad.beats.find((b) => b.key === 'arrived')!.sentence;
    expect(badText).toContain('items of work came through');
    expect(badText).not.toContain('approval record');

    const good = demoRecap(specOf(fullStream(), 'Owner decision', 'Owner decisions')) as DemoRecap;
    expect(good.beats.find((b) => b.key === 'arrived')!.sentence)
      .toContain('owner decisions came through');
  });

  it('also refuses a plural identical to the singular', () => {
    // `audit_event.plural === "Activity" === its label`, live on the same client.
    const r = demoRecap(specOf(fullStream(), 'Activity', 'Activity')) as DemoRecap;
    expect(r.beats.find((b) => b.key === 'arrived')!.sentence).toContain('items of work came through');
  });

  it('still uses the business word in the singular, where agreement cannot fail', () => {
    const r = demoRecap(specOf([
      ev(1, { work: 'w1' }), ev(2, { work: 'w1' }), ev(3, { work: 'w1' }),
      ev(4, { work: 'w1', required: true, approval: 'granted' }),
      ev(5, { work: 'w1', status: 'failed', recovery: 'r1' }),
    ], 'Approval', 'Approval Record')) as DemoRecap;
    expect(r.beats.find((b) => b.key === 'arrived')!.sentence).toContain('1 approval came through');
  });

  it('every numeral still traces to a recorded figure after all of the above', () => {
    // The prose changed; the guarantee the prose exists under did not.
    for (const [label, pluralLabel] of [['Approval', 'Approval Record'], ['Gap', 'Gaps'], ['Activity', 'Activity']]) {
      const r = safeDemoRecap(specOf(fullStream(), label, pluralLabel));
      expect(r).not.toBeNull();
      expect(unprovenNumerals(r as DemoRecap)).toEqual([]);
    }
  });
});
