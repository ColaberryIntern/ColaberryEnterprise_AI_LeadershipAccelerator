/**
 * cardCorrectionNotes - RND-28.
 *
 * The one thing worth getting right here is the DISTINCTION, not the wording: a verdict
 * that says "you left something out" must produce an instruction, and a verdict that says
 * "you ran out of room" must produce nothing, so the caller retries unchanged with a
 * bigger budget instead of telling a truncated card to add a footer.
 */
import { correctionNoteFor, noteForFailure, TRUNCATION_CODES } from '../cardCorrectionNotes';
import { TYPE_REQUIRED_MARKERS } from '../cardCompletenessGate';

describe('noteForFailure', () => {
  it('resolves a per-type marker to the gate\'s OWN label, not a restatement of it', () => {
    const note = noteForFailure('missing_marker:confidence', 'build_breakdown');
    const label = TYPE_REQUIRED_MARKERS.build_breakdown.find((m) => m.code === 'missing_marker:confidence')!.label;
    expect(note).toBe(label);
    // Pinned so a reworded label cannot silently stop mentioning the marker itself.
    expect(note).toContain('Confidence:');
  });

  it('returns null for a marker code the type does not require', () => {
    // prompt_lab requires a <pre>, not a footer. Inventing an instruction for a rule
    // that does not apply to this type would be worse than saying nothing.
    expect(noteForFailure('missing_marker:confidence', 'prompt_lab')).toBeNull();
  });

  it('returns null when no type is given, since marker rules are per-type', () => {
    expect(noteForFailure('missing_marker:confidence', null)).toBeNull();
    expect(noteForFailure('missing_marker:confidence')).toBeNull();
  });

  it('names the specific tag for an unclosed tag', () => {
    expect(noteForFailure('unclosed_tag:ol')).toContain('</ol>');
  });

  it('quotes the dangling word for an unfinished sentence', () => {
    expect(noteForFailure('dangling_prose:because')).toContain('"because"');
  });

  it('is silent on every truncation code', () => {
    for (const code of ['cut_off_mid_tag', 'ends_mid_markup', 'dangling_open_quote', 'whitespace_derail']) {
      expect(noteForFailure(code)).toBeNull();
    }
  });

  it('is silent on an unknown code rather than guessing', () => {
    expect(noteForFailure('some_rule_added_later')).toBeNull();
  });
});

describe('correctionNoteFor', () => {
  it('THE PRODUCTION CASE: a dropped footer becomes an actionable instruction', () => {
    const note = correctionNoteFor(['missing_marker:confidence'], 'build_breakdown');
    expect(note).not.toBeNull();
    expect(note).toContain('Confidence:');
    expect(note).toContain('incomplete');
    expect(note).toContain('strict JSON');
  });

  it('lists several misses as separate bullets', () => {
    const note = correctionNoteFor(['missing_marker:source', 'missing_marker:confidence'], 'market_intelligence')!;
    expect(note.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(2);
  });

  it('de-duplicates instructions that two codes share', () => {
    const note = correctionNoteFor(['unclosed_tag:li', 'unclosed_tag:li'], 'build_breakdown')!;
    expect(note.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(1);
  });

  it('THE DISTINCTION: an all-truncation verdict produces NO note', () => {
    // Null is what tells the caller to retry unchanged. An empty scolding would make
    // the retry different without making it better.
    expect(correctionNoteFor(['cut_off_mid_tag', 'ends_mid_markup'], 'build_breakdown')).toBeNull();
  });

  it('a mixed verdict keeps the actionable half and drops the truncation half', () => {
    const note = correctionNoteFor(['cut_off_mid_tag', 'missing_marker:confidence'], 'build_breakdown')!;
    expect(note).toContain('Confidence:');
    expect(note.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(1);
  });

  it('an empty verdict produces no note', () => {
    expect(correctionNoteFor([], 'build_breakdown')).toBeNull();
  });

  /**
   * A mutation that disabled the TRUNCATION_CODES guard entirely changed no behaviour and
   * failed no test. That is not a gap in the tests - it is the truth about the guard: none
   * of those four codes has an instruction to suppress, so each falls through to null on
   * its own. The guard is the written rule, and it starts doing real work the moment that
   * stops being true.
   *
   * So rather than assert the guard fires (it cannot be observed), this asserts the
   * CONDITION under which it is redundant. When someone gives a truncation code an
   * instruction, this fails and says so, instead of the guard quietly swallowing it.
   */
  describe('the truncation guard', () => {
    it('is silent for every truncation code, however that silence is reached', () => {
      for (const code of TRUNCATION_CODES) {
        expect(noteForFailure(code, 'build_breakdown')).toBeNull();
      }
    });

    it('is still belt-and-braces: no truncation code has an instruction behind the guard', () => {
      // The moment this fails, the guard has become load-bearing. Read its comment, keep
      // it, and change this test to assert it fires - do not delete either.
      const withInstruction = [...TRUNCATION_CODES].filter((code) => {
        // Ask the two sources the guard sits in front of, bypassing the guard itself.
        const isStatic = ['missing_body_html', 'body_text_too_short'].includes(code);
        const isPrefixed = code.startsWith('unclosed_tag:') || code.startsWith('dangling_prose:');
        const isMarker = code.startsWith('missing_marker:');
        return isStatic || isPrefixed || isMarker;
      });
      expect(withInstruction).toEqual([]);
    });

    it('names the codes it covers, so the set cannot be emptied unnoticed', () => {
      expect([...TRUNCATION_CODES].sort()).toEqual([
        'cut_off_mid_tag', 'dangling_open_quote', 'ends_mid_markup', 'whitespace_derail',
      ]);
    });
  });

  it('tells the model NOT to trade the body away for the footer', () => {
    // The failure mode a bare "add the footer" invites, and the reason the instruction
    // is explicit about returning the whole card.
    const note = correctionNoteFor(['missing_marker:confidence'], 'build_breakdown')!;
    expect(note).toContain('Do not shorten the body');
  });

  it('covers every marker code the gate can emit, for every type that has one', () => {
    // The control. A rule added to the gate without an instruction here would retry
    // blind, which is the exact defect this module exists to remove - so this fails
    // loudly rather than degrading quietly.
    const uncovered: string[] = [];
    for (const [type, markers] of Object.entries(TYPE_REQUIRED_MARKERS)) {
      for (const m of markers) {
        if (!noteForFailure(m.code, type)) uncovered.push(`${type}/${m.code}`);
      }
    }
    expect(uncovered).toEqual([]);
  });
});
