import { statementsFromItems } from '../demoPublishReviewService';

/*
 * The service's pure half: turning understanding items into the statements a review compares
 * against. The database half is thin glue over two queries and is exercised by the route tests;
 * this is the part with rules in it, and the rules are what a reviewer's trust rests on.
 */
describe('demoPublishReviewService: statementsFromItems', () => {
  it('contributes both the restatement and the client\'s own words, marked apart', () => {
    const out = statementsFromItems([{
      dimension: 'pain',
      value: 'Quotes take three days to price',
      source_quote: 'honestly our quotes just sit there for three days',
    }]);
    expect(out).toEqual([
      { label: 'pain', text: 'Quotes take three days to price', verbatim: false },
      { label: 'pain (their words)', text: 'honestly our quotes just sit there for three days', verbatim: true },
    ]);
  });

  it('keeps an item that has only a value, and one that has only a quote', () => {
    expect(statementsFromItems([{ dimension: 'goal', value: 'Price a quote in an hour' }]))
      .toEqual([{ label: 'goal', text: 'Price a quote in an hour', verbatim: false }]);

    expect(statementsFromItems([{ dimension: 'goal', source_quote: 'an hour would change everything' }]))
      .toEqual([{ label: 'goal (their words)', text: 'an hour would change everything', verbatim: true }]);
  });

  it('falls back to a generic label when the dimension is missing or not a string', () => {
    const out = statementsFromItems([
      { value: 'No dimension on this one' },
      { dimension: 42 as unknown as string, value: 'Nor a usable one here' },
    ]);
    expect(out.map((s) => s.label)).toEqual(['statement', 'statement']);
  });

  it('drops blank, whitespace-only and non-string text rather than comparing against nothing', () => {
    const out = statementsFromItems([
      { dimension: 'a', value: '' },
      { dimension: 'b', value: '   ' },
      { dimension: 'c', value: 123 as unknown as string },
      { dimension: 'd', source_quote: '\n\t ' },
      { dimension: 'e', value: 'kept' },
    ]);
    expect(out).toEqual([{ label: 'e', text: 'kept', verbatim: false }]);
  });

  it('trims surrounding whitespace, so a quote is compared on its words not its padding', () => {
    const out = statementsFromItems([{ dimension: 'x', value: '  padded out  ' }]);
    expect(out[0].text).toBe('padded out');
  });

  it('returns nothing for an empty list', () => {
    expect(statementsFromItems([])).toEqual([]);
  });
});
