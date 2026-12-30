/**
 * nearQuote - the customer's own passage behind a quote the model did not copy word for word. PURE.
 *
 * 2026-12-29: 6 of 22 points from the first real client's interview were refused because the quote was not
 * exact, and nobody saw them go. A refused quote is still no evidence, so the item never keeps it; but when
 * most of its words are there, in order, in one passage the CUSTOMER said, the point is worth a person's look.
 *
 * Invented quotes and the interviewer's own words stay refused: the search runs over customer text only.
 */
import { normalizeQuote, type QuoteIndex } from './extractionQuotes';

/** Share of the quote's words that must appear, in order, in one passage. */
export const NEAR_QUOTE_SHARE = 0.8;
/** Under this many words a match could be chance. */
const MIN_WORDS = 5;
/** A passage may run this much longer than the quote: room for words the model skipped, not for a stitched one. */
const WINDOW_SLACK = 1.5;
/** Marks a kept-but-unconfirmed point in the understanding's `rejected` list. */
export const NEAR_QUOTE_REASON = 'near_quote:';

const bare = (w: string): string => w.replace(/[^\p{L}\p{N}]/gu, '');

/** Longest common subsequence length. */
function inOrder(a: readonly string[], b: readonly string[]): number {
  let prev = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const row = [0];
    for (let j = 1; j <= b.length; j++) row[j] = x === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    prev = row;
  }
  return prev[b.length];
}

/** The closest real customer passage, or null when nothing is close enough. */
export function nearestCustomerPassage(quote: string, index: QuoteIndex): string | null {
  const want = normalizeQuote(quote).split(' ').map(bare).filter(Boolean);
  if (want.length < MIN_WORDS) return null;
  const size = Math.ceil(want.length * WINDOW_SLACK);
  const known = new Set(want);
  const need = Math.ceil(want.length * NEAR_QUOTE_SHARE);

  let best: { hits: number; text: string } | null = null;
  // One stretch of speech at a time: words from two separate answers are not something they said.
  for (const passage of index.has_turns ? index.customer_passages : [index.all_text]) {
    const found = closestIn(passage.split(' ').filter((w) => bare(w)), want, known, size, need);
    if (found && (!best || found.hits > best.hits)) best = found;
  }
  return best?.text ?? null;
}

function closestIn(source: string[], want: string[], known: ReadonlySet<string>, size: number, need: number): { hits: number; text: string } | null {
  const words = source.map(bare);
  let best = { hits: 0, at: -1 };
  for (let i = 0; i < words.length; i++) {
    if (!known.has(words[i])) continue; // a best passage always starts on one of the quote's words
    const window = words.slice(i, i + size);
    if (window.filter((w) => known.has(w)).length < need) continue;
    const hits = inOrder(want, window);
    if (hits > best.hits) best = { hits, at: i };
  }
  if (best.at < 0 || best.hits < need) return null;
  let end = Math.min(best.at + size, words.length);
  while (end > best.at && !known.has(words[end - 1])) end--;
  return { hits: best.hits, text: source.slice(best.at, end).join(' ') };
}
