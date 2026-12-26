/** SC4.1: the opportunities screen's presentation rules, without a browser. */
import {
  MAX_OWN_CHARS, OWN_BLURB, OWN_TAG_LABEL, basisLine, factsOf, formatThousands, highlightSegments, ownCard,
  prefersReducedMotion, understoodPhrases, withOwnFirst, type ViewCard,
} from '../opportunityView';

const c = (rank: number, tag: ViewCard['tag'], title = `T${rank}`, quote: string | null = null): ViewCard => ({
  rank, key: tag === 'own' ? null : `x.k${rank}`, title, blurb: 'b', tag, tag_label: 'l', quote, range: { low: 1000, high: 2000 }, unit: 'u',
});
const P = { industry_id: 'construction', industry_name: 'Construction', size: '35-person', place: 'Dallas' };
const NONE = { industry_id: 'general', industry_name: null, size: null, place: null };

describe('highlightSegments', () => {
  it('marks every occurrence, any case, and keeps the text exactly', () => {
    const segs = highlightSegments('Estimates late. estimates again.', ['estimates']);
    expect(segs).toEqual([
      { text: 'Estimates', hit: true }, { text: ' late. ', hit: false }, { text: 'estimates', hit: true }, { text: ' again.', hit: false },
    ]);
    expect(segs.map((s) => s.text).join('')).toBe('Estimates late. estimates again.');
  });
  it('merges overlapping and touching matches into one run', () => {
    expect(highlightSegments('abcdef', ['abcd', 'cdef'])).toEqual([{ text: 'abcdef', hit: true }]);
    expect(highlightSegments('abcdef', ['abc', 'def'])).toEqual([{ text: 'abcdef', hit: true }]);
  });
  it('ignores short, blank, null and absent phrases', () => {
    expect(highlightSegments('we do AI', ['we', 'AI', '  ', null, undefined, 'zzz'])).toEqual([{ text: 'we do AI', hit: false }]);
  });
  it('an empty answer is one empty run', () => {
    expect(highlightSegments('', ['abc'])).toEqual([{ text: '', hit: false }]);
  });
  it('a phrase at the very end leaves no trailing empty run', () => {
    expect(highlightSegments('slow estimates', ['estimates'])).toEqual([{ text: 'slow ', hit: false }, { text: 'estimates', hit: true }]);
  });
});

describe('factsOf and basisLine', () => {
  it('industry, size, place, then each raised problem in order; common ones are not facts', () => {
    expect(factsOf(P, [c(1, 'mentioned', 'A'), c(2, 'common', 'B'), c(3, 'mentioned', 'C')]).map((f) => f.label))
      .toEqual(['Construction', '35-person', 'Dallas', 'A', 'C']);
  });
  it('an unknown industry claims nothing', () => {
    expect(factsOf(NONE, [c(1, 'common')])).toEqual([]);
    expect(basisLine(NONE, [c(1, 'common')])).toBe('Based on common workflows in businesses like yours. Add your own below.');
  });
  it('the basis line names what the visitor shared when any card is theirs', () => {
    expect(basisLine(P, [c(1, 'common')])).toBe('Based on common workflows in construction. Add your own below.');
    expect(basisLine(P, [c(1, 'own'), c(2, 'common')])).toBe('Based on what you shared and common workflows in construction.');
    expect(basisLine(P, [c(1, 'mentioned')])).toBe('Based on what you shared and common workflows in construction.');
  });
  it('understood phrases are size, place and each quote', () => {
    expect(understoodPhrases(P, [c(1, 'mentioned', 'A', 'slow bids'), c(2, 'common')])).toEqual(['35-person', 'Dallas', 'slow bids']);
    expect(understoodPhrases(NONE, [c(1, 'common')])).toEqual([]);
  });
});

describe('ownCard and withOwnFirst', () => {
  it('the visitor\'s problem becomes an unsized "You added this" card', () => {
    expect(ownCard('  late   invoices ')).toEqual({
      rank: 1, key: null, title: 'Late invoices', blurb: OWN_BLURB, tag: 'own', tag_label: OWN_TAG_LABEL, quote: null, range: null, unit: null,
    });
  });
  it('long titles cut at a word; one long word is cut where it must be', () => {
    expect(ownCard('our invoices go out late every month')).toMatchObject({ title: 'Our invoices go out late every...' });
    expect(ownCard('a'.repeat(40)).title).toBe(`A${'a'.repeat(31)}...`);
    expect(ownCard('x'.repeat(34)).title).toBe('X'.concat('x'.repeat(33)));
  });
  it('goes first, exactly three remain, ranks follow the new order; a second one goes first again', () => {
    const base = [c(1, 'mentioned', 'A'), c(2, 'common', 'B'), c(3, 'common', 'C')];
    const once = withOwnFirst(base, ownCard('mine'));
    expect(once.map((x) => [x.rank, x.title])).toEqual([[1, 'Mine'], [2, 'A'], [3, 'B']]);
    expect(withOwnFirst(once, ownCard('second')).map((x) => x.title)).toEqual(['Second', 'Mine', 'A']);
    expect(base.map((x) => x.rank)).toEqual([1, 2, 3]);
  });
  it('the box limit is a sane number', () => { expect(MAX_OWN_CHARS).toBe(120); });
});

describe('formatThousands', () => {
  it.each([[27000, '$27K'], [1000, '$1K'], [1234000, '$1,234K'], [999, '$999'], [0, '$0']])('%d reads %s', (n, s) => {
    expect(formatThousands(n)).toBe(s);
  });
});

describe('prefersReducedMotion', () => {
  const original = window.matchMedia;
  afterEach(() => { window.matchMedia = original; });
  it('follows the media query, and is false where matchMedia does not exist', () => {
    window.matchMedia = ((q: string) => ({ matches: q === '(prefers-reduced-motion: reduce)' })) as unknown as typeof window.matchMedia;
    expect(prefersReducedMotion()).toBe(true);
    window.matchMedia = ((q: string) => ({ matches: false, media: q })) as unknown as typeof window.matchMedia;
    expect(prefersReducedMotion()).toBe(false);
    (window as unknown as { matchMedia?: unknown }).matchMedia = undefined;
    expect(prefersReducedMotion()).toBe(false);
  });
});
