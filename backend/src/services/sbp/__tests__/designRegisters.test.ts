/**
 * Eight trades, each one earned or refused.
 *
 * The archetype tests prove the six ROOMS are different. These prove the other axis: that two
 * businesses watched the same way still look different, and that a spec cannot simply announce a
 * trade it has no evidence for. The second half is the one that matters, because a register that
 * is granted on request is a decoration with a validator's name on it.
 */
import {
  DESIGN_REGISTERS,
  REGISTER_KINDS,
  REGISTER_TOKENS,
  EVIDENCE_SOURCES,
  MIN_MARKERS,
  MIN_SOURCES,
  registerFor,
  registerTokens,
  evidenceText,
  proveRegister,
  validateRegister,
} from '../demoShape/designRegisters';
import { DESIGN_ARCHETYPES } from '../demoShape/designArchetypes';
import { DESIGN_TOKENS, TOKEN_GROUPS, validateDesign, differingGroups } from '../demoShape/designTokens';
import { contrastFailures } from '../demoShape/designContrast';

/** A spec whose nouns, guardrails, systems and role all say the same trade. */
const specFor = (kind: string, over: Record<string, unknown> = {}) => {
  const byKind: Record<string, Record<string, unknown>> = {
    clinical: {
      entities: { patient: {}, encounter: {} },
      policy_refs: ['hipaa-minimum-necessary'],
      evidence_refs: ['ehr://chart/8812'],
      role: 'Charge nurse',
    },
    civic: {
      entities: { permit: {}, applicant: {} },
      policy_refs: ['ordinance-14-2'],
      evidence_refs: ['docket://hearing/41'],
      role: 'Permit examiner',
    },
    industrial: {
      entities: { batch: {}, operator: {} },
      policy_refs: ['lockout-tagout'],
      evidence_refs: ['sensor://line-3/throughput'],
      role: 'Shift supervisor',
    },
    financial: {
      entities: { invoice: {}, posting: {} },
      policy_refs: ['aml-threshold'],
      evidence_refs: ['ledger://account/7781'],
      role: 'Reconciliation analyst',
    },
    legal: {
      entities: { matter: {}, clause: {} },
      policy_refs: ['privilege-review'],
      evidence_refs: ['exhibit://discovery/22'],
      role: 'Litigation paralegal',
    },
    logistics: {
      entities: { shipment: {}, lane: {} },
      policy_refs: ['carrier-tender-window'],
      evidence_refs: ['manifest://load/4410'],
      role: 'Dock dispatcher',
    },
    hospitality: {
      entities: { reservation: {}, folio: {} },
      policy_refs: ['guest-privacy'],
      evidence_refs: ['booking://stay/2291'],
      role: 'Front desk lead',
    },
    field: {
      entities: { crew: {}, visit: {} },
      policy_refs: ['site-safety-briefing'],
      evidence_refs: ['truck://territory/west'],
      role: 'Field tech coordinator',
    },
  };
  const d = byKind[kind] || {};
  return {
    app: {
      name: 'Demo',
      descriptor: 'Does the work.',
      persona: { name: 'Sam', role: d.role as string },
      register: { kind, why: 'Because this is what the business is.', evidence: ['stated'] },
    },
    entities: d.entities as Record<string, unknown>,
    events: [{
      policy_refs: d.policy_refs as string[],
      evidence_refs: d.evidence_refs as string[],
      side_effects: [],
      action: 'record',
    }],
    ...over,
  };
};

describe('each register is a whole, safe, legible contribution', () => {
  it('sets exactly the seven tokens a register is allowed to set', () => {
    for (const r of DESIGN_REGISTERS) {
      expect({ kind: r.kind, tokens: Object.keys(r.tokens).sort() })
        .toEqual({ kind: r.kind, tokens: [...REGISTER_TOKENS].sort() });
    }
  });

  it('names only tokens the engine actually defines', () => {
    for (const r of DESIGN_REGISTERS) {
      for (const t of Object.keys(r.tokens)) {
        expect({ kind: r.kind, token: t, known: (DESIGN_TOKENS as readonly string[]).includes(t) })
          .toEqual({ kind: r.kind, token: t, known: true });
      }
    }
  });

  it('would survive the contract that refuses unsafe values', () => {
    for (const r of DESIGN_REGISTERS) {
      expect({ kind: r.kind, problems: validateDesign(r.tokens) })
        .toEqual({ kind: r.kind, problems: [] });
    }
  });

  it('gives a reason per group it touches, and each one rejects an alternative', () => {
    for (const r of DESIGN_REGISTERS) {
      expect(Object.keys(r.reasons).sort()).toEqual(['brand', 'chart', 'type']);
      for (const [group, reason] of Object.entries(r.reasons)) {
        expect({ kind: r.kind, group, rejects: /Rejected:/.test(reason) })
          .toEqual({ kind: r.kind, group, rejects: true });
      }
      expect(r.why.length).toBeGreaterThan(60);
    }
  });
});

describe('a register layered on a room stays legible, measured on the composed palette', () => {
  it('clears WCAG AA on every room it can be worn in, which is all forty-eight', () => {
    /*
     * The failure this exists to catch. Each register and each archetype is legible ALONE, and
     * that proves nothing about the combination: the register brings its own accent and the
     * archetype keeps `accent-ink`, so a light register accent on a room that pairs it with white
     * text is a pair neither test would ever have evaluated. Forty-eight compositions, measured.
     */
    for (const a of DESIGN_ARCHETYPES) {
      for (const r of DESIGN_REGISTERS) {
        const composed = { ...a.tokens, ...r.tokens };
        expect({ room: `${a.kind}+${r.kind}`, failures: contrastFailures(composed) })
          .toEqual({ room: `${a.kind}+${r.kind}`, failures: [] });
      }
    }
  });

  it('leaves every room still stating all 28 tokens after the trade is applied', () => {
    for (const a of DESIGN_ARCHETYPES) {
      for (const r of DESIGN_REGISTERS) {
        expect(Object.keys({ ...a.tokens, ...r.tokens }).sort()).toEqual([...DESIGN_TOKENS].sort());
      }
    }
  });
});

describe('the two axes are really two axes', () => {
  it('separates two trades in the same room by three token groups, the bar D8 will enforce', () => {
    const room = DESIGN_ARCHETYPES[0];
    for (let i = 0; i < DESIGN_REGISTERS.length; i += 1) {
      for (let j = i + 1; j < DESIGN_REGISTERS.length; j += 1) {
        const a = { ...room.tokens, ...DESIGN_REGISTERS[i].tokens };
        const b = { ...room.tokens, ...DESIGN_REGISTERS[j].tokens };
        const groups = differingGroups(a, b).sort();
        expect({ pair: `${DESIGN_REGISTERS[i].kind} vs ${DESIGN_REGISTERS[j].kind}`, groups })
          .toEqual({
            pair: `${DESIGN_REGISTERS[i].kind} vs ${DESIGN_REGISTERS[j].kind}`,
            groups: ['brand', 'chart', 'type'],
          });
      }
    }
  });

  it('separates two rooms wearing the same trade by the other six groups', () => {
    /*
     * SIX now, and the history of this number is worth keeping. It was written expecting a clean
     * three-and-three split, which was wrong: `chart` is shared, because the register sets the
     * series while the room keeps the grid, the now-line and the chart text, so chart moves when
     * either axis moves. That made it four. Tempo and stakes then added `density` and `motion`,
     * both wholly the room's, and it became six.
     *
     * Each time the number was left reading what the design actually is rather than what a tidier
     * sentence would say, because a test bent to match the sentence is the sentence checking
     * itself. The one exception is spelled out below: two rooms that are both read while nothing
     * moves tie on motion, which is a fact about those rooms and not about the partition.
     */
    const STILL_ROOMS: ReadonlyArray<string> = ['ledger', 'chronicle'];
    const trade = DESIGN_REGISTERS[0];
    for (let i = 0; i < DESIGN_ARCHETYPES.length; i += 1) {
      for (let j = i + 1; j < DESIGN_ARCHETYPES.length; j += 1) {
        const a = { ...DESIGN_ARCHETYPES[i].tokens, ...trade.tokens };
        const b = { ...DESIGN_ARCHETYPES[j].tokens, ...trade.tokens };
        const groups = differingGroups(a, b).sort();
        const bothStill = STILL_ROOMS.includes(DESIGN_ARCHETYPES[i].kind)
          && STILL_ROOMS.includes(DESIGN_ARCHETYPES[j].kind);
        const expected = bothStill
          ? ['chart', 'density', 'status', 'surface', 'text']
          : ['chart', 'density', 'motion', 'status', 'surface', 'text'];
        expect({ pair: `${DESIGN_ARCHETYPES[i].kind} vs ${DESIGN_ARCHETYPES[j].kind}`, groups })
          .toEqual({
            pair: `${DESIGN_ARCHETYPES[i].kind} vs ${DESIGN_ARCHETYPES[j].kind}`,
            groups: expected,
          });
      }
    }
  });

  it('partitions the tokens: one group wholly the trade, five wholly the room, two shared', () => {
    /*
     * The partition, stated as a fact rather than as a sentence in a comment. `type` and `brand`
     * belong entirely to the trade, `surface`, `text` and `status` entirely to the room, and
     * `chart` is split on purpose. Writing it this way means a future edit that quietly moves a
     * token across the line fails here instead of being discovered as a demo that looks wrong.
     */
    /*
     * Updated when tempo and stakes landed. `density` and `motion` are wholly the ROOM's, and that
     * placement is the substantive decision in this change rather than a detail: how densely a
     * page is spaced and how slowly it moves describe how the work is WATCHED, not what trade it
     * is. A freight wallboard and a clinic wallboard are read from the same distance at the same
     * pace; a clinic wallboard and a clinic ledger are not.
     */
    const owned = new Set<string>(REGISTER_TOKENS);
    const partition: Record<string, string> = {};
    for (const [group, tokens] of Object.entries(TOKEN_GROUPS)) {
      const mine = tokens.filter((t) => owned.has(t)).length;
      partition[group] = mine === 0 ? 'room' : mine === tokens.length ? 'trade' : 'shared';
    }
    expect(partition).toEqual({
      type: 'trade',
      brand: 'shared',
      surface: 'room',
      text: 'room',
      status: 'room',
      chart: 'shared',
      density: 'room',
      motion: 'room',
    });
    /*
     * Both shared groups are shared for a stated reason, and the reasons are different.
     *
     * `brand` keeps `demo` with the room because the simulated badge is the PLATFORM's mark, not
     * the business's: a demo that rebrands its own "this is simulated" label per trade is doing
     * the one piece of branding it must never do. `chart` keeps the grid, the now-line and the
     * chart text with the room because those say how closely this room is read, while the series
     * is the trade's own subject.
     */
    expect(REGISTER_TOKENS).not.toContain('demo');
    expect(REGISTER_TOKENS).not.toContain('now');
  });

  it('gives every one of the forty-eight combinations its own look', () => {
    const seen = new Set<string>();
    for (const a of DESIGN_ARCHETYPES) {
      for (const r of DESIGN_REGISTERS) {
        seen.add(JSON.stringify({ ...a.tokens, ...r.tokens }));
      }
    }
    expect(seen.size).toBe(DESIGN_ARCHETYPES.length * DESIGN_REGISTERS.length);
    expect(seen.size).toBe(48);
  });
});

describe('a trade has to be shown, not announced', () => {
  it('proves each of the eight from a spec whose own content says so', () => {
    for (const kind of REGISTER_KINDS) {
      const proof = proveRegister(kind, specFor(kind));
      expect({ kind, proven: proof?.proven, sources: (proof?.sources || []).length >= MIN_SOURCES })
        .toEqual({ kind, proven: true, sources: true });
    }
  });

  it('refuses every one of the eight when the spec says nothing about it', () => {
    /*
     * The assertion the whole module is for. An empty spec must not prove ANY register: if it
     * proved even one, the marker vocabulary for that trade is matching something structural
     * rather than something the business said.
     */
    const empty = { app: { name: 'X', descriptor: '', persona: { name: 'Y', role: '' } }, events: [] };
    for (const kind of REGISTER_KINDS) {
      expect({ kind, proven: proveRegister(kind, empty)?.proven }).toEqual({ kind, proven: false });
    }
  });

  it('refuses a trade whose markers all sit in ONE place, because that is a coincidence', () => {
    /*
     * A spec that names `invoice` and `ledger` as entities and says nothing financial anywhere
     * else has one person's naming habit, not a business. Two sources is the bar precisely so a
     * single list of nouns cannot carry a claim on its own.
     */
    const oneSource = {
      app: { name: 'X', descriptor: '', persona: { name: 'Y', role: '' } },
      entities: { invoice: {}, posting: {}, ledger: {} },
      events: [],
    };
    const proof = proveRegister('financial', oneSource);
    expect(proof?.markers.length).toBeGreaterThanOrEqual(MIN_MARKERS);
    expect({ sources: proof?.sources, proven: proof?.proven })
      .toEqual({ sources: ['entities'], proven: false });
  });

  it('refuses a trade carried by ONE word repeated across every source', () => {
    // The other half of the pair rule. One noun in four places is still one noun.
    const oneWord = {
      app: { name: 'X', descriptor: 'patient work', persona: { name: 'Y', role: 'patient lead' } },
      entities: { patient: {} },
      events: [{ policy_refs: ['patient'], evidence_refs: ['patient'], side_effects: [], action: 'patient' }],
    };
    const proof = proveRegister('clinical', oneWord);
    expect(proof?.markers).toEqual(['patient']);
    expect(proof?.sources.length).toBeGreaterThanOrEqual(MIN_SOURCES);
    expect(proof?.proven).toBe(false);
  });

  it('matches whole words only, so a marker inside a longer word proves nothing', () => {
    /*
     * `care plan` must not be matched by `healthcareplanner`, and `dose` must not be matched by
     * `diagnose`. A substring check would have passed both and made the vocabulary meaningless.
     */
    const sneaky = {
      app: { name: 'X', descriptor: 'we diagnose', persona: { name: 'Y', role: 'healthcareplanner' } },
      entities: { diagnoses: {}, doser: {} },
      events: [],
    };
    const proof = proveRegister('clinical', sneaky);
    expect(proof?.markers).toEqual([]);
    expect(proof?.proven).toBe(false);
  });

  it('splits on punctuation, so a marker survives the separators a real spec uses', () => {
    // `patient_id`, `care-plan` and `ehr://chart/1` are what specs actually contain.
    const text = evidenceText({
      app: { persona: { role: 'nurse' }, descriptor: '' },
      entities: { patient_id: {}, 'care-plan': {} },
      events: [{ policy_refs: [], evidence_refs: ['ehr://chart/1'], side_effects: [], action: '' }],
    });
    expect(text.entities).toContain(' patient ');
    expect(text.entities).toContain(' care plan ');
    expect(text.systems).toContain(' ehr ');
  });

  it('reads all four evidence sources, so none is quietly dead', () => {
    /*
     * The trap this guards is specific and has cost this pipeline four times: a validator reading
     * a field the contract does not carry reads nothing forever and refuses every claim while
     * blaming the business. Each source is checked here on its own.
     */
    const seen: string[] = [];
    for (const source of EVIDENCE_SOURCES) {
      const only: Record<string, unknown> = {
        app: { name: 'X', descriptor: '', persona: { name: 'Y', role: '' } },
        events: [],
      };
      if (source === 'entities') only.entities = { shipment: {} };
      if (source === 'guardrails') only.events = [{ policy_refs: ['shipment'], evidence_refs: [], side_effects: [], action: '' }];
      if (source === 'systems') only.events = [{ policy_refs: [], evidence_refs: ['shipment'], side_effects: [], action: '' }];
      if (source === 'role') (only.app as Record<string, unknown>).persona = { name: 'Y', role: 'shipment lead' };
      const proof = proveRegister('logistics', only);
      if (proof?.sources.includes(source)) seen.push(source);
    }
    expect(seen).toEqual([...EVIDENCE_SOURCES]);
  });
});

describe('the boundary refuses what the evidence does not support', () => {
  it('passes a spec with no register claim at all', () => {
    expect(validateRegister({ app: { name: 'X' } })).toEqual([]);
  });

  it('passes a proven claim', () => {
    expect(validateRegister(specFor('clinical'))).toEqual([]);
  });

  it('refuses a claim the spec does not show, and says what it DID find', () => {
    const bluffing = specFor('clinical');
    bluffing.app.register = { kind: 'logistics', why: 'We ship things.', evidence: ['trust us'] };
    const problems = validateRegister(bluffing);
    expect(problems).toHaveLength(1);
    expect(problems[0].path).toBe('app.register.kind');
    // A refusal that only says no sends the reader to guess which noun was missing.
    expect(problems[0].message).toContain('logistics');
    expect(problems[0].message).toContain('markers needed');
  });

  it('refuses a kind that is not a register at all', () => {
    const bogus = specFor('clinical');
    (bogus.app as Record<string, unknown>).register = { kind: 'dental', why: 'x', evidence: ['y'] };
    const problems = validateRegister(bogus);
    expect(problems).toHaveLength(1);
    expect(problems[0].message).toContain('not a register this engine knows');
  });

  it('does not read the claim\'s own evidence prose, which is the point', () => {
    /*
     * A spec could write anything in `evidence`. If stuffing the trade's whole vocabulary in
     * there proved the claim, the check would be a spelling test the claimant writes themselves.
     */
    const stuffed = {
      app: {
        name: 'X',
        descriptor: '',
        persona: { name: 'Y', role: '' },
        register: {
          kind: 'clinical',
          why: 'We are a hospital, honestly.',
          evidence: ['patient', 'encounter', 'triage', 'ehr', 'hipaa', 'discharge'],
        },
      },
      events: [],
    };
    expect(validateRegister(stuffed)).toHaveLength(1);
  });

  it('still refuses when the prose is the ONLY thing standing between one source and two', () => {
    /*
     * Found by mutation, and the finding was in the TEST above, not in the code.
     *
     * Feeding `register.why` and `register.evidence` into an evidence source left the whole
     * suite green. The stuffed spec above was still refused, but for the wrong reason: all the
     * stuffed markers landed in one source, and MIN_SOURCES refused it on the count. So that
     * test proves the prose cannot prove a claim BY ITSELF, which is a weaker thing than the
     * prose never being read, and the weaker claim was the only one checked.
     *
     * This is the case that can tell the two apart. The spec's real content carries two clinical
     * markers in ONE source, so it is one source short and nothing else. The prose carries two
     * more. If the prose were read as a source, the count would be met and the claim would pass.
     * Under code that does not read it, the claim is still refused, and the refusal still names
     * the one real source it found.
     */
    const oneSourceShort = {
      app: {
        name: 'X',
        descriptor: '',
        persona: { name: 'Y', role: '' },
        register: {
          kind: 'clinical',
          why: 'Our nurses work from a chart.',
          evidence: ['triage', 'discharge'],
        },
      },
      entities: { patient: {}, encounter: {} },
      events: [],
    };
    const proof = proveRegister('clinical', oneSourceShort);
    expect(proof?.sources).toEqual(['entities']);
    expect(proof?.markers.length).toBeGreaterThanOrEqual(MIN_MARKERS);
    expect(proof?.proven).toBe(false);
    expect(validateRegister(oneSourceShort)).toHaveLength(1);
  });
});

describe('lookups are total and do not guess', () => {
  it('returns null for nonsense rather than throwing', () => {
    for (const bad of [undefined, null, '', 'dental', 42, {}, 'CLINICAL', 'clinical ']) {
      expect(registerFor(bad)).toBeNull();
      expect(registerTokens(bad)).toBeNull();
      expect(proveRegister(bad, specFor('clinical'))).toBeNull();
    }
  });

  it('hands back the same object for a known kind', () => {
    expect(registerTokens('legal')).toBe(registerFor('legal')!.tokens);
  });

  it('knows exactly eight, each one listed once', () => {
    expect(DESIGN_REGISTERS.map((r) => r.kind)).toEqual([...REGISTER_KINDS]);
    expect(new Set(REGISTER_KINDS).size).toBe(8);
  });

  it('gives each trade its own typeface pairing and its own accent', () => {
    const pairs = DESIGN_REGISTERS.map((r) => `${r.tokens.display}/${r.tokens.body}`);
    const accents = DESIGN_REGISTERS.map((r) => r.tokens.accent);
    expect(new Set(pairs).size).toBe(DESIGN_REGISTERS.length);
    expect(new Set(accents).size).toBe(DESIGN_REGISTERS.length);
  });
});
