/**
 * Three rooms that are actually different, and legible.
 *
 * Two things get proven here that prose cannot. The first is DISTINCTNESS: every demo this
 * pipeline produced looked alike for months, and the reason nobody noticed is that nothing ever
 * compared two of them. The second is CONTRAST, computed from the hex values rather than asserted
 * beside them, because "this palette is legible" written next to a color nobody measured is how a
 * palette ends up illegible.
 */
import {
  DESIGN_ARCHETYPES,
  ARCHETYPE_KINDS,
  UNHOUSED_KINDS,
  designForAttention,
  archetypeFor,
} from '../demoShape/designArchetypes';
import { CONTRAST_PAIRS, contrastRatio, missingTokens } from '../demoShape/designContrast';
import { ATTENTION_MODELS } from '../demoShape/attentionModel';
import { DESIGN_TOKENS, TOKEN_GROUPS, validateDesign, differingGroups } from '../demoShape/designTokens';

describe('each room is a whole room', () => {
  it('states every token the engine defines, so none is half-applied', () => {
    for (const a of DESIGN_ARCHETYPES) {
      expect({ kind: a.kind, missing: missingTokens(a.tokens) }).toEqual({ kind: a.kind, missing: [] });
    }
  });

  it('states ONLY tokens the engine defines', () => {
    for (const a of DESIGN_ARCHETYPES) {
      expect(Object.keys(a.tokens).sort()).toEqual([...DESIGN_TOKENS].sort());
    }
  });

  it('would survive its own contract, which is the one that refuses unsafe values', () => {
    // The archetypes are ours, not a spec's, but they travel the same path, so they are held to
    // the same grammar. A hand-written palette with a stray `rgb()` would be refused at persist.
    for (const a of DESIGN_ARCHETYPES) {
      expect({ kind: a.kind, problems: validateDesign(a.tokens) }).toEqual({ kind: a.kind, problems: [] });
    }
  });

  it('gives a reason for every token group, not just for the palette as a whole', () => {
    for (const a of DESIGN_ARCHETYPES) {
      expect(Object.keys(a.reasons).sort()).toEqual(Object.keys(TOKEN_GROUPS).sort());
    }
  });

  it('rejects an alternative in every reason, because a reason with no alternative is a description', () => {
    // The rule D6's justification gate will enforce, applied to the first thing that needs it.
    for (const a of DESIGN_ARCHETYPES) {
      for (const [group, reason] of Object.entries(a.reasons)) {
        expect({ kind: a.kind, group, rejects: /Rejected:/.test(reason) })
          .toEqual({ kind: a.kind, group, rejects: true });
      }
    }
  });

  it('says why the room exists at all, in a sentence somebody could disagree with', () => {
    for (const a of DESIGN_ARCHETYPES) {
      expect(a.why.length).toBeGreaterThan(60);
    }
  });
});

describe('the rooms are measurably different from each other', () => {
  it('differs in at least three token groups between any two, which is the gate D8 will enforce', () => {
    /*
     * The measurement that was never taken. A count of differing TOKENS would be the wrong
     * measure, because a palette nudged by one shade would score high while reading as the same
     * room. Groups are what a reader actually perceives as different.
     */
    for (let i = 0; i < DESIGN_ARCHETYPES.length; i += 1) {
      for (let j = i + 1; j < DESIGN_ARCHETYPES.length; j += 1) {
        const a = DESIGN_ARCHETYPES[i];
        const b = DESIGN_ARCHETYPES[j];
        const groups = differingGroups(a.tokens, b.tokens);
        expect({ pair: `${a.kind} vs ${b.kind}`, count: groups.length })
          .toEqual({ pair: `${a.kind} vs ${b.kind}`, count: Object.keys(TOKEN_GROUPS).length });
      }
    }
  });

  it('sets each room in a different typeface pairing', () => {
    const pairs = DESIGN_ARCHETYPES.map((a) => `${a.tokens.display}/${a.tokens.body}`);
    expect(new Set(pairs).size).toBe(DESIGN_ARCHETYPES.length);
  });

  it('gives each room its own accent, so the brand mark is not shared', () => {
    const accents = DESIGN_ARCHETYPES.map((a) => a.tokens.accent);
    expect(new Set(accents).size).toBe(DESIGN_ARCHETYPES.length);
  });

  it('differs from the engine default in type and brand, so applying one is visible', () => {
    for (const a of DESIGN_ARCHETYPES) {
      expect(differingGroups({}, a.tokens)).toEqual(expect.arrayContaining(['type', 'brand']));
    }
  });
});

describe('every room is legible, measured rather than claimed', () => {
  it('meets WCAG AA on every pair the engine puts next to each other', () => {
    for (const a of DESIGN_ARCHETYPES) {
      for (const [fg, bg] of CONTRAST_PAIRS) {
        const ratio = contrastRatio(a.tokens[fg], a.tokens[bg]);
        // Reported with the names and the rounded ratio, so a failure says WHICH pair and by how
        // much rather than "expected true, received false".
        expect({ room: a.kind, pair: `${fg} on ${bg}`, aa: ratio >= 4.5, ratio: Math.round(ratio * 10) / 10 })
          .toMatchObject({ room: a.kind, pair: `${fg} on ${bg}`, aa: true });
      }
    }
  });

  it('computes a ratio the same way WCAG does, on the cases with known answers', () => {
    // Without this, the contrast test above could pass because the function is wrong.
    expect(Math.round(contrastRatio('#000000', '#FFFFFF') * 100) / 100).toBe(21);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBe(1);
  });

  it('weights the channels by perceived brightness, which gray cases cannot prove', () => {
    /*
     * Found by mutation: replacing WCAG's 0.2126 / 0.7152 / 0.0722 coefficients with a flat
     * average of the three channels passed all thirty palette assertions AND both known-answer
     * cases above, because black, white and gray have equal channels and so cannot tell the two
     * formulas apart. A palette could then have been tuned against a contrast function that
     * weighted blue nine times too heavily, and nothing here would have said so.
     *
     * The three primaries on white are the cases that separate them. These ratios are the
     * published WCAG values; under a flat average all three would read 2.74.
     */
    expect(contrastRatio('#FF0000', '#FFFFFF')).toBeCloseTo(4.0, 1);
    expect(contrastRatio('#00FF00', '#FFFFFF')).toBeCloseTo(1.37, 1);
    expect(contrastRatio('#0000FF', '#FFFFFF')).toBeCloseTo(8.59, 1);
  });

  it('is symmetric, so pair order cannot hide a failure', () => {
    expect(contrastRatio('#0B5FA5', '#FFFFFF')).toBeCloseTo(contrastRatio('#FFFFFF', '#0B5FA5'), 10);
  });
});

describe('every way of watching has a room, and anything else falls back', () => {
  it('houses all six, with none left falling back', () => {
    /*
     * These two assertions read as one claim and are not. The first says the set is exactly the
     * six the engine knows; the second says nothing was left behind. Written separately because
     * a single `toEqual` against a hand-typed list of six passes just as happily when a seventh
     * attention model is added and nobody gives it a room.
     */
    expect([...ARCHETYPE_KINDS].sort()).toEqual([...ATTENTION_MODELS].sort());
    expect(UNHOUSED_KINDS).toEqual([]);
  });

  it('still refuses to guess for a kind this engine does not know', () => {
    /*
     * D3 proved this with the three models that had no room yet. All six are housed now, so the
     * only unhoused case left is a kind from outside the vocabulary, and that is the case that
     * actually has to keep working: a spec carrying a kind this build has never heard of must
     * render the engine's own look rather than the nearest room. Dressing an unknown claim in
     * somebody else's room is the behavior this ladder exists to end, and the assertion for it
     * must not disappear along with the gap that first motivated it.
     */
    for (const unknown of ['dashboard', 'wallboards', 'WALLBOARD', 'gate ', '']) {
      expect(designForAttention(unknown)).toBeNull();
    }
  });

  it('returns null for nonsense rather than throwing', () => {
    for (const bad of [undefined, null, '', 'dashboard', 42, {}]) {
      expect(designForAttention(bad)).toBeNull();
      expect(archetypeFor(bad)).toBeNull();
    }
  });

  it('hands back the same object shape for a housed kind', () => {
    expect(designForAttention('gate')).toBe(archetypeFor('gate')!.tokens);
  });
});
