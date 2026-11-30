import { redactTranscript } from '../transcriptRedact';

// Fictional 555-01xx numbers only. Each variant is how speech-to-text has been seen to write a spoken number.
const SPELLED_RUN = /\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\W+){6,}(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/i;

describe('transcript redaction (AB2.3): no phone number survives in any shape', () => {
  it.each([
    ['spaced 3-3-4', '214 555 0187'],
    ['dashed', '214-555-0187'],
    ['parenthesized', '(214) 555-0187'],
    ['dotted', '214.555.0187'],
    ['+1 spaced', '+1 214 555 0187'],
    ['+1 packed', '+12145550187'],
    ['packed 11', '12145550187'],
    ['double-spaced', '214  555  0187'],
    ['pairs', '21 45 55 01 87'],
    ['3-3-2-2', '214 555 01 87'],
    ['digit by digit', '2 1 4 5 5 5 0 1 8 7'],
    ['comma groups', '214, 555, 0187'],
    ['slashes', '214/555/0187'],
    ['with an extension', '214-555-0187x12'],
    ['7-digit local', '555-0187'],
    ['spelled words', 'two one four five five five zero one eight seven'],
    ['spelled with oh', 'five five five oh one eight seven'],
    ['spelled, comma separated', 'two, one, four, five, five, five, zero, one, eight, seven'],
    ['mixed words and digits', 'two one four 555 0187'],
  ])('%s', (_n, number) => {
    const out = redactTranscript(`Caller: sure, call me at ${number} ok. Agent: thanks.`);
    expect(out).toContain('<phone>');
    expect(out).not.toMatch(/\d{3,}/);
    expect(out).not.toMatch(SPELLED_RUN);
    expect(out).toMatch(/^Caller: sure, call me at <phone>/);
  });

  it.each([
    ['en dash', '214–555–0187'],
    ['em dash', '214—555—0187'],
    ['colons', '214:555:0187'],
    ['underscores', '214_555_0187'],
    ['pipes', '214 | 555 | 0187'],
    ['and between groups', '214 and 555 and 0187'],
    ['um / uh fillers', '214 um 555 uh 0187'],
    ['spelled with then', 'two one four, then five five five, then oh one eight seven'],
    ['double / triple', '214 triple five 0187'],
    ['letter O for zero', '214 555 O187'],
    ['full-width digits', '２１４ ５５５ ０１８７'],
  ])('AB2.3 follow-up, %s', (_n, number) => {
    const out = redactTranscript(`Caller: sure, call me at ${number} ok. Agent: thanks.`);
    expect(out).toContain('<phone>');
    expect(out).not.toMatch(/\d{3,}/);
    expect(out).not.toMatch(SPELLED_RUN);
  });

  it('AB2.3 follow-up: a number split across two caller lines is caught; the next label stays', () => {
    const out = redactTranscript('Caller: it is 214 555\nCaller: 0187 thanks\nAgent: got it.');
    expect(out).not.toMatch(/\d{3,}/);
    expect(out).toContain('<phone>');
    expect(out).toContain('Agent: got it.');
    // an AGENT line in between breaks the run: the agent's words are never swallowed
    expect(redactTranscript('Caller: 214 555\nAgent: go on\nCaller: 01')).toBe('Caller: 214 555\nAgent: go on\nCaller: 01');
  });

  it('known limit, stated: tens words are not counted as digits', () => {
    expect(redactTranscript('five fifty five, zero one eighty seven')).toContain('fifty');
  });

  it('keeps ordinary speech with "and", "oh" and "one"', () => {
    const s = 'Caller: Oh, one more thing, and then I have two questions about week 3 and week 4.';
    expect(redactTranscript(s)).toBe(s);
  });

  it('keeps ordinary speech, short numbers and times', () => {
    const s = 'Agent: the class is on Tuesday at 10 AM, it takes 12 weeks and costs about 200 dollars. One more thing: I have two questions.';
    expect(redactTranscript(s)).toBe(s);
  });

  it('still removes emails and links (shared redactText)', () => {
    const out = redactTranscript('Caller: email jo@example.com or see https://example.com/apply?id=7');
    expect(out).not.toContain('jo@example.com');
    expect(out).not.toContain('/apply');
  });

  it('blanks other long digit runs too (a long date or a large amount): the safe direction', () => {
    expect(redactTranscript('on 2026-11-29')).toBe('on <phone>');
  });
});
