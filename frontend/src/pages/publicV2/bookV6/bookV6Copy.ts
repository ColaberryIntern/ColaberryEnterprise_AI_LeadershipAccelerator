/**
 * The /book page's words and destinations (WS2.8). His book.json and the live BookV2 say the same
 * things; where they differ, the live page wins and the difference is named here.
 *
 *   SEO title and description: the live page's (his: "Trust Before Intelligence, the book behind
 *     the method" and a description that repeats the 95% statistic).
 *   "Get the e-book": the live destination, the e-book panel (#cbv2-book-copy). His goes to the
 *     band that holds it (#copy); the panel keeps the live id, so the button lands on the form.
 *   "The ideas in practice": his #ideas, the same section the live #cbv2-ideas named (no other
 *     page or email links to the old anchor; grep 2026-12-30).
 *   "Talk to us about the ideas": /demo-pilot, the live destination (his demo-pilot.html).
 * Facts: title, author, his role and the attributed 95%/5% are the live page's. No price, date
 * or ISBN is shown on either page, so none is shown here.
 */

export const BOOK_ROUTE = '/book';
/** The attributed statistic (claims registry). Its wording is his lead. */
export const BOOK_CLAIM = 'book.trust.attributed';

export const BOOK_SEO = {
  title: 'Trust before intelligence',
  description:
    'The book behind the method, and the three ideas from it that shape every ' +
    'Colaberry engagement: prove one before you scale ten, work where the work ' +
    'already lives, and measure what shipped rather than who attended.',
} as const;

export const BOOK_LINKS = {
  home: '/',
  ebook: '#cbv2-book-copy',
  ideas: '#ideas',
  demoPilot: '/demo-pilot',
} as const;

export interface BookIdea {
  readonly n: string;
  readonly title: string;
  readonly why: string;
  readonly soWe: string;
}

/**
 * The three ideas: descriptions of how Colaberry works, the same category of statement as the
 * service copy, not claims about the world. Identical on his page and the live one.
 */
export const BOOK_IDEAS: readonly BookIdea[] = [
  {
    n: '01',
    title: 'Prove one before you scale ten.',
    why: 'Pilots fail when they are announced as transformations. Trust comes from seeing one thing work.',
    soWe: 'Start every Build and Guide engagement with a demo pilot on one real process.',
  },
  {
    n: '02',
    title: 'Work where the work already lives.',
    why: 'AI that sits beside the business, in a separate tool, rarely becomes how the business runs.',
    soWe: 'Build workflows inside your current systems, and applications designed around how you work.',
  },
  {
    n: '03',
    title: 'Measure what shipped, not who attended.',
    why: 'Capability that cannot be evidenced is not capability.',
    soWe: 'Compute readiness from what your people build, not from course completion.',
  },
];
