/**
 * The design a spec may ask for, and the design it may not.
 *
 * Two things are being proven here. The first is ordinary: the vocabulary is closed and a bad
 * value is refused with the token named. The second is the one that matters, because these values
 * are written into CSS custom properties and a custom property is substituted wherever `var()`
 * appears: a spec must not be able to put anything of its own choosing into a stylesheet.
 */
import {
  DESIGN_TOKENS,
  TYPE_TOKENS,
  FONT_STACKS,
  TOKEN_GROUPS,
  isDesignValue,
  validateDesign,
  resolveDesign,
  differingGroups,
} from '../demoShape/designTokens';

describe('the vocabulary is closed and matches the engine', () => {
  it('carries the 33 tokens the stylesheet defines, with no duplicates', () => {
    /*
     * 28 until 5 Dec 2026, when tempo and stakes added four density lengths and one duration.
     * The number is asserted rather than derived on purpose: this test's job is to notice that
     * the vocabulary grew, because a token added here and not defined in the engine stylesheet
     * is a property a spec may set that nothing reads, which is the `app.accent` defect again.
     */
    expect(DESIGN_TOKENS).toHaveLength(33);
    expect(new Set(DESIGN_TOKENS).size).toBe(33);
  });

  it('groups every token exactly once, so a group count cannot double-count a change', () => {
    const grouped = Object.values(TOKEN_GROUPS).flat();
    expect(grouped.slice().sort()).toEqual([...DESIGN_TOKENS].slice().sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  it('treats only the two typeface tokens as typefaces', () => {
    expect([...TYPE_TOKENS].sort()).toEqual(['body', 'display']);
  });

  it('offers the engine its own two faces, so "today" is expressible as a design', () => {
    expect(FONT_STACKS.grotesk_display).toContain('Space Grotesk');
    expect(FONT_STACKS.inter_body).toContain('Inter');
  });

  it('names no font stack that would need a download', () => {
    /*
     * Embedding or self-hosting a face is Ali's decision and has not been made. Every stack here
     * must be built from faces already present on the machines these demos are read on, so this
     * asserts the one property that cannot be eyeballed: no stack reaches for the network.
     */
    for (const stack of Object.values(FONT_STACKS)) {
      expect(stack).not.toMatch(/url\(|@import|https?:/i);
      expect(stack).toMatch(/sans-serif|serif|monospace|system-ui/);
    }
  });
});

describe('a value is refused unless it is safe to write into a stylesheet', () => {
  it('accepts a plain hex colour in all three lengths', () => {
    for (const hex of ['#fff', '#C20E1E', '#C20E1E80']) {
      expect(isDesignValue('accent', hex)).toBe(true);
    }
  });

  it('REFUSES a value that tries to close the declaration and write its own rule', () => {
    const problems = validateDesign({ accent: 'red; } html { display: none } :root { --x: 1' });
    expect(problems).toHaveLength(1);
    expect(problems[0].path).toBe('app.design.accent');
  });

  it('REFUSES a url(), which is how a custom property stops being inert', () => {
    expect(validateDesign({ ground: 'url(javascript:alert(1))' })).toHaveLength(1);
    expect(validateDesign({ ground: "url('//evil.test/x.png')" })).toHaveLength(1);
  });

  it('refuses a function even when it is one the engine itself uses', () => {
    // The engine's own defaults are `color-mix()`. A spec states colours; the stylesheet mixes
    // them. Allowing a function here would be a second grammar to validate for no gain.
    expect(validateDesign({ 'ok-bg': 'color-mix(in srgb, red 10%, #fff)' })).toHaveLength(1);
    expect(validateDesign({ 'chart-ink': 'var(--ink)' })).toHaveLength(1);
  });

  it('refuses a named colour, so every colour in a design is a stated value', () => {
    expect(validateDesign({ accent: 'rebeccapurple' })).toHaveLength(1);
  });

  it('refuses a typeface given as a stack instead of by name', () => {
    /*
     * The font stack that reaches the page is looked up in this repo's own table, so a spec naming
     * a stack directly is a spec trying to put its own text into a `font-family`.
     */
    const problems = validateDesign({ body: 'Comic Sans MS, cursive' });
    expect(problems).toHaveLength(1);
    expect(problems[0].message).toContain('typeface stacks this engine carries');
  });

  it('refuses a token the engine does not define, and says how many it has', () => {
    const problems = validateDesign({ 'brand-gradient': '#fff' });
    expect(problems[0].path).toBe('app.design.brand-gradient');
    expect(problems[0].message).toContain('33');
  });

  /*
   * ------------------------------------------------- the tempo and stakes grammars
   *
   * Three new value kinds landed on 5 Dec 2026, and each is an injection surface before it is a
   * feature: every one of these strings is substituted into the stylesheet wherever `var()` names
   * it. A custom property is not inert, so the bar is the same as `HEX` has always held, which is
   * that a value must be COMPLETE and must not be able to continue into another declaration.
   *
   * The payloads below are the ones that actually work against a naive check. A pattern missing
   * either anchor matches a substring, so `10px; color: red` passes an unanchored length test;
   * `var()` nested in a property is the documented way a property stops being inert; and `url()`
   * inside one is substituted in contexts that fetch it. Every one is listed per kind rather than
   * once, because a grammar is only as safe as its weakest branch and these are three branches.
   */
  const PAYLOADS = [
    '10px; color: red',
    '10px}html{display:none',
    'var(--accent)',
    'url(https://example.test/x.png)',
    'calc(10px + 2px)',
    'expression(alert(1))',
    '10px !important',
    '10 px',
    '',
    ' ',
  ];

  it('refuses every injection payload for a length token, on every branch', () => {
    for (const token of ['row-pad', 'card-pad', 'stack-gap'] as const) {
      for (const bad of PAYLOADS) {
        expect([token, bad, isDesignValue(token, bad)]).toEqual([token, bad, false]);
      }
      // And accepts the plain thing it is for.
      expect(isDesignValue(token, '0px')).toBe(true);
      expect(isDesignValue(token, '18px')).toBe(true);
    }
  });

  it('bounds a length, because 400px of padding is a broken page and not a design', () => {
    expect(isDesignValue('row-pad', '59px')).toBe(true);
    expect(isDesignValue('row-pad', '60px')).toBe(false);
    expect(isDesignValue('row-pad', '400px')).toBe(false);
    // No other unit, however reasonable it looks: one unit is one grammar to validate.
    for (const u of ['1rem', '1em', '1%', '1vh', '1pt', '10']) {
      expect([u, isDesignValue('row-pad', u)]).toEqual([u, false]);
    }
  });

  it('refuses every injection payload for the reading measure, and bounds it', () => {
    for (const bad of [...PAYLOADS, '68ch; x: y', '9ch', '200ch', '68px']) {
      expect([bad, isDesignValue('measure', bad)]).toEqual([bad, false]);
    }
    expect(isDesignValue('measure', '30ch')).toBe(true);
    expect(isDesignValue('measure', '78ch')).toBe(true);
    expect(isDesignValue('measure', '119ch')).toBe(true);
    expect(isDesignValue('measure', '120ch')).toBe(false);
  });

  it('refuses every injection payload for the duration, and bounds it', () => {
    for (const bad of [...PAYLOADS, '.2s; x: y', '3s', '-1s', '200ms', '.2', 'infinite']) {
      expect([bad, isDesignValue('motion', bad)]).toEqual([bad, false]);
    }
    // Zero is a real value and the whole point of the ledger's claim, so it must be accepted.
    expect(isDesignValue('motion', '0s')).toBe(true);
    expect(isDesignValue('motion', '.12s')).toBe(true);
    expect(isDesignValue('motion', '0.32s')).toBe(true);
    expect(isDesignValue('motion', '1.5s')).toBe(true);
    expect(isDesignValue('motion', '2s')).toBe(true);
  });

  it('never lets a refused value reach the stylesheet through resolveDesign', () => {
    /*
     * The belt to validateDesign's braces, and the one that matters more. `resolveDesign` runs on
     * paths that never met the contract (a student's local folder, `standalone.html`), so it has
     * to drop a bad value on its own rather than trusting that something upstream refused it.
     */
    const resolved = resolveDesign({
      'row-pad': '10px; color: red',
      motion: 'var(--accent)',
      measure: '9ch',
      'card-pad': '18px',
    });
    expect(resolved).toEqual([{ property: '--card-pad', value: '18px' }]);
  });

  it('refuses a non-string value rather than coercing it', () => {
    expect(validateDesign({ accent: 123 })).toHaveLength(1);
    expect(validateDesign({ accent: null })).toHaveLength(1);
    expect(validateDesign({ accent: ['#fff'] })).toHaveLength(1);
  });

  it('reports every offending token at once, not the first', () => {
    const problems = validateDesign({ accent: 'red', body: 'Papyrus', nope: '#fff' });
    expect(problems).toHaveLength(3);
  });

  it('accepts a design whose every entry is valid', () => {
    expect(validateDesign({ accent: '#1F3A8A', body: 'corbel', display: 'bahnschrift' })).toEqual([]);
  });
});

describe('an absent design is not an error, and an empty one is', () => {
  it('passes a spec that states no design at all', () => {
    expect(validateDesign(undefined)).toEqual([]);
    expect(validateDesign(null)).toEqual([]);
  });

  it('refuses an empty object, because a design of nothing is a mistake not a choice', () => {
    expect(validateDesign({})).toHaveLength(1);
  });

  it('refuses a design that is not an object', () => {
    expect(validateDesign('dark mode please')).toHaveLength(1);
    expect(validateDesign([])).toHaveLength(1);
  });
});

describe('resolving turns a choice into properties the engine understands', () => {
  it('prefixes every property and resolves a typeface name to its stack', () => {
    const out = resolveDesign({ accent: '#C20E1E', body: 'sitka' });
    expect(out).toEqual([
      { property: '--accent', value: '#C20E1E' },
      { property: '--body', value: FONT_STACKS.sitka },
    ]);
  });

  it('emits properties in the engine\'s own token order, so the same design is the same bytes', () => {
    const a = resolveDesign({ body: 'corbel', accent: '#fff' });
    const b = resolveDesign({ accent: '#fff', body: 'corbel' });
    expect(a).toEqual(b);
  });

  it('drops an invalid entry rather than refusing, because it runs after the boundary', () => {
    /*
     * A spec that reaches this function with a bad value never met the contract: it came off a
     * student's disk or out of `standalone.html`. A local demo should open in the engine default
     * rather than refuse to open, so this degrades instead of throwing.
     */
    expect(resolveDesign({ accent: 'red; }', body: 'corbel' }))
      .toEqual([{ property: '--body', value: FONT_STACKS.corbel }]);
  });

  it('emits nothing for an absent or empty design', () => {
    expect(resolveDesign(undefined)).toEqual([]);
    expect(resolveDesign({})).toEqual([]);
  });
});

describe('measuring whether two designs are actually different', () => {
  it('names the groups that moved, which is the measurement nothing ever took', () => {
    const wallboard = { display: 'bahnschrift', accent: '#1F3A8A' };
    const chronicle = { display: 'sitka', accent: '#1F3A8A' };
    expect(differingGroups(wallboard, chronicle)).toEqual(['type']);
  });

  it('counts a group once however many of its tokens moved', () => {
    const a = { ink: '#111111', muted: '#555555' };
    const b = { ink: '#222222', muted: '#666666' };
    expect(differingGroups(a, b)).toEqual(['text']);
  });

  it('says two identical designs differ in nothing, which is the gate D8 will fail on', () => {
    const same = { accent: '#2E6A86', body: 'inter_body' };
    expect(differingGroups(same, same)).toEqual([]);
  });

  it('sees a design against no design, so today\'s engine scores against any real one', () => {
    expect(differingGroups({}, { display: 'cambria', accent: '#912018' }).sort())
      .toEqual(['brand', 'type']);
  });
});
