import { buildQuoteIndex, quoteNeedle, quoteViolation } from '../extractionQuotes';
import * as extractor from '../projectUnderstandingExtractor';

/**
 * Fixtures are the real refusals from the W.T. Kenney interview on production, 2026-12-15:
 * the customer's own words, refused because the model ended a clause with a period where
 * the customer had carried on with a comma.
 */
const CONVERSATION = [
  'user: We want every piece of extra work captured the moment it is asked for, with photos, hours, materials and a signature, then priced the same day.',
  'assistant: What specific features do you think would help the estimator the most in this new system to make their job easier?',
  'user: Customer and pricing data must stay private: the superintendent sees only his own ticket, never our rates or margin.',
  'user: In the first 90 days success would be: every piece of extra work has a ticket the same day, tickets are signed or noticed before the crew leaves.',
].join('\n');

const index = buildQuoteIndex(CONVERSATION, 'chat');

describe('a quote the model closed with a period it did not find', () => {
  it.each([
    'We want every piece of extra work captured the moment it is asked for, with photos, hours, materials and a signature.',
    'Customer and pricing data must stay private: the superintendent sees only his own ticket.',
    'In the first 90 days success would be: every piece of extra work has a ticket the same day.',
    '"the superintendent sees only his own ticket,"',
  ])('is accepted: %s', (quote) => {
    expect(quoteViolation(quote, index)).toBeNull();
  });
});

describe('what the check still refuses', () => {
  it('the interviewer quoted as the customer', () => {
    expect(
      quoteViolation('What specific features do you think would help the estimator the most in this new system to make their job easier?', index),
    ).toBe('source_quote is the agent speaking, not the customer');
  });

  it('an invented quote', () => {
    expect(quoteViolation('We lose forty thousand dollars a year.', index)).toBe('source_quote does not appear in the conversation');
  });

  it('a paraphrase: one word changed', () => {
    expect(quoteViolation('Customer and pricing data must remain private.', index)).toBe('source_quote does not appear in the conversation');
  });

  it('a comma inside the quote that the customer did not use', () => {
    expect(quoteViolation('hours, materials, and a signature', index)).toBe('source_quote does not appear in the conversation');
  });

  it('two separate passages joined into one quote', () => {
    expect(quoteViolation('then priced the same day. Customer and pricing data', index)).toBe('source_quote does not appear in the conversation');
  });

  it('a quote that is only punctuation', () => {
    expect(quoteViolation(' ... ', index)).toBe('source_quote has no words in it');
  });

  it('an empty quote is still "no quote", not a refusal', () => {
    expect(quoteViolation('', index)).toBeNull();
  });
});

describe('quoteNeedle', () => {
  it('drops only the edges', () => {
    expect(quoteNeedle(' "Stay private: his own ticket, never our rates." ')).toBe('stay private: his own ticket, never our rates');
  });

  it('is idempotent', () => {
    const once = quoteNeedle('Five groups.');
    expect(quoteNeedle(once)).toBe(once);
  });
});

describe('the split kept the extractor contract', () => {
  it('re-exports the quote helpers from the extractor', () => {
    expect(extractor.quoteViolation).toBe(quoteViolation);
    expect(extractor.buildQuoteIndex).toBe(buildQuoteIndex);
  });

  it('asks for every stated fact, not the first sentence of each answer', () => {
    const prompt = extractor.buildExtractionSystemPrompt('chat');
    expect(prompt).toContain('one item per distinct statement');
    expect(prompt).toContain("go back through every one of the customer's answers");
    expect(prompt).toContain('do not add a period they did not write');
    // The honesty rules are unchanged.
    expect(prompt).toContain('NEVER present an assumption as a fact');
    expect(prompt).toContain('Do not invent integrations');
  });
});
