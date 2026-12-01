/**
 * The card redactor must not eat UUIDs — and must still eat cards.
 *
 * ## What happened
 *
 * `CC_RE` treats a hyphen as a card separator, and a UUID's first three groups are 8+4+4 = 16
 * characters. When they all land as digits, the run matches and the id is rewritten mid-string.
 * It failed a REQUIRED CI check on a pull request that touched none of this code, which is how it
 * was found; the same rewrite happens in production on prompts and payloads leaving for a
 * third-party LLM or voice provider.
 *
 * ## The shape of these tests
 *
 * Half of them assert the fix, and half assert it did not go too far. A redactor that stops
 * eating ids by also failing to catch cards is a worse bug than the one being fixed, so every
 * real card format is pinned here with a value.
 */
import { redactSensitive, uuidSpans } from '../piiRedaction';

/** The exact value from the CI failure, kept so the regression is reproduced and not paraphrased. */
const CI_FAILURE_ID = '81505987-1294-4301-86a2-d85bf601df74';

describe('ids survive', () => {
  it('leaves the UUID from the CI failure completely alone', () => {
    expect(redactSensitive(CI_FAILURE_ID)).toBe(CI_FAILURE_ID);
  });

  it('POSITIVE CONTROL: that id really does match the card pattern', () => {
    // Without this, the assertion above would pass even if the pattern had simply been broken
    // so that it matched nothing at all, which is the failure mode this fix must avoid.
    const CC_RE = /\b\d(?:[ -]?\d){12,15}\b/g;
    expect(CC_RE.test(CI_FAILURE_ID)).toBe(true);
    expect(uuidSpans(CI_FAILURE_ID)).toEqual([[0, 36]]);
  });

  it('leaves an all-digit id alone wherever it sits in a sentence', () => {
    const before = `correlation ${CI_FAILURE_ID} finished`;
    expect(redactSensitive(before)).toBe(before);
    const after = `${CI_FAILURE_ID} is the correlation id`;
    expect(redactSensitive(after)).toBe(after);
  });

  it('leaves several ids in one string alone', () => {
    const two = `${CI_FAILURE_ID} then 20931118-1234-4567-9012-345678901234`;
    expect(redactSensitive(two)).toBe(two);
  });

  it('leaves uppercase and mixed-case ids alone', () => {
    const upper = CI_FAILURE_ID.toUpperCase();
    expect(redactSensitive(upper)).toBe(upper);
  });

  it('protects an id that follows an SSN, where the offsets shift', () => {
    // The SSN replacement is shorter or longer than what it replaced, so every later offset
    // moves. If the spans were computed on the ORIGINAL text this assertion is what fails.
    const before = `ssn 123-45-6789 then ${CI_FAILURE_ID}`;
    expect(redactSensitive(before)).toBe(`ssn [REDACTED-SSN] then ${CI_FAILURE_ID}`);
  });

  it('measured: no randomly generated id is rewritten', () => {
    // About 1 in 833 of these matched the card pattern before the fix, so a few thousand is
    // enough for this to have failed reliably.
    const { randomUUID } = require('crypto') as typeof import('crypto');
    const rewritten: string[] = [];
    for (let i = 0; i < 5000; i += 1) {
      const id = randomUUID();
      if (redactSensitive(id) !== id) rewritten.push(id);
    }
    expect(rewritten).toEqual([]);
  });
});

describe('cards are still caught, which is the point of the thing', () => {
  it.each([
    ['16 digits, unseparated', '4111111111111111'],
    ['16 digits, space-grouped 4-4-4-4', '4111 1111 1111 1111'],
    ['16 digits, dash-grouped 4-4-4-4', '4111-1111-1111-1111'],
    ['15 digits, unseparated (Amex)', '378282246310005'],
    ['15 digits, grouped 4-6-5 (Amex)', '3782 822463 10005'],
    ['14 digits, unseparated (Diners)', '30569309025904'],
    ['13 digits, unseparated (old Visa)', '4222222222222'],
  ])('%s is redacted', (_label, card) => {
    expect(redactSensitive(card)).toContain('[REDACTED-CARD]');
    expect(redactSensitive(card)).not.toContain(card);
  });

  it('redacts a card sitting in a sentence beside an id', () => {
    const out = redactSensitive(`card 4111-1111-1111-1111 for ${CI_FAILURE_ID}`);
    expect(out).toContain('[REDACTED-CARD]');
    // The id beside it is untouched: the fix is targeted, not a blanket retreat.
    expect(out).toContain(CI_FAILURE_ID);
  });

  it('still redacts a card that happens to appear INSIDE a longer id-looking string', () => {
    // Not a UUID — wrong group lengths — so the protection must not apply.
    const notAnId = '4111-1111-1111-1111-extra';
    expect(redactSensitive(notAnId)).toContain('[REDACTED-CARD]');
  });

  it('still redacts an SSN', () => {
    expect(redactSensitive('123-45-6789')).toBe('[REDACTED-SSN]');
  });

  it('leaves short digit runs alone, as before', () => {
    expect(redactSensitive('order 12345')).toBe('order 12345');
  });
});

describe('uuidSpans', () => {
  it('finds nothing in text with no ids', () => {
    expect(uuidSpans('no ids here, just 4111111111111111')).toEqual([]);
  });

  it('reports a half-open span that covers exactly the id', () => {
    const text = `xx ${CI_FAILURE_ID} yy`;
    expect(uuidSpans(text)).toEqual([[3, 3 + CI_FAILURE_ID.length]]);
    expect(text.slice(3, 3 + CI_FAILURE_ID.length)).toBe(CI_FAILURE_ID);
  });

  it('does not treat a wrong-shaped hex run as an id', () => {
    // 8-4-4-4-11: one short in the last group.
    expect(uuidSpans('81505987-1294-4301-86a2-d85bf601df7')).toEqual([]);
  });
});
