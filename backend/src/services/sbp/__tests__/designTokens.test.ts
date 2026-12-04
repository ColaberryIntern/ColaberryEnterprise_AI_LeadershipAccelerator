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
  it('carries the 28 tokens the stylesheet defines, with no duplicates', () => {
    expect(DESIGN_TOKENS).toHaveLength(28);
    expect(new Set(DESIGN_TOKENS).size).toBe(28);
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
    expect(problems[0].message).toContain('28');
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
