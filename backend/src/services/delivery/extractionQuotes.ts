/**
 * extractionQuotes - the check that a quoted claim is real, and that the customer said it.
 *
 * Split out of projectUnderstandingExtractor.ts on 2026-12-22, when that file passed the
 * 500-line ceiling. One responsibility: given a conversation and a quote, say whether the
 * quote's words are the customer's own. It calls no model and touches no database.
 *
 * The extractor re-exports everything here, so existing imports keep working.
 */

/* ── Quotes have to be real, and they have to be theirs ───────────── */

/**
 * Speaker labels that mean "the customer" in each kind of source.
 *
 * A document has no speakers, so every word in it is quotable and the check degrades to
 * verbatim-only.
 *
 * `QuoteSource` is derived from this table, so an extraction source added elsewhere without
 * an entry here is a compile error at the call site rather than a silent "nobody is the
 * customer".
 */
const CUSTOMER_LABELS = {
  voice_transcript: ['human', 'user', 'customer', 'caller', 'client', 'prospect'],
  chat: ['user', 'human', 'customer', 'client', 'prospect'],
  document: [] as string[],
};

export type QuoteSource = keyof typeof CUSTOMER_LABELS;

export interface QuoteIndex {
  /** Whether the conversation had recognisable `speaker:` turns at all. */
  has_turns: boolean;
  /** Normalised text of everything the CUSTOMER said. */
  customer_text: string;
  /** The same text, one entry per stretch the customer spoke without the agent in between. */
  customer_passages: string[];
  /** Normalised text of the whole conversation, both sides. */
  all_text: string;
}

/**
 * Compare quotes the way a person would, not the way a byte comparator would.
 *
 * Transcripts come back with curly apostrophes and doubled spaces; a model reproducing a
 * quote will often straighten the punctuation without changing a word. Failing an item
 * over `’` versus `'` would punish the model for being right, so the comparison is
 * normalised on both sides. Nothing beyond punctuation and whitespace is touched - the
 * WORDS still have to match, which is the entire point of the check.
 */
export function normalizeQuote(s: string): string {
  return (s || '')
    .replace(/[‘’ʼ‛]/g, "'")
    .replace(/[“”‟]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * The quote as it is searched for: normalised, then with the punctuation at its two EDGES
 * taken off.
 *
 * Measured on production on 2026-12-22. Four of the five items refused on the W.T. Kenney
 * interview were the customer's own words, refused because the model ended a clause with a
 * period where the customer had carried on with a comma: "the superintendent sees only his
 * own ticket." against "...his own ticket, never our rates". The refused items included the
 * customer's success targets and their privacy rule, so the build ran without either.
 *
 * Only edge punctuation and wrapping quote marks go. Every word, and every mark BETWEEN
 * words, still has to appear in order, so a paraphrase or an invented quote is refused
 * exactly as before.
 */
export function quoteNeedle(quote: string): string {
  return normalizeQuote(quote)
    .replace(/^["'\s]+/, '')
    .replace(/[\s.,;:!?…"']+$/, '')
    .trim();
}

function parseTurns(conversation: string): Array<{ speaker: string; text: string }> {
  const turns: Array<{ speaker: string; text: string }> = [];

  conversation.split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\s*([A-Za-z][A-Za-z0-9 _-]{0,20}):\s?(.*)$/);
    if (match) {
      turns.push({ speaker: match[1].trim().toLowerCase(), text: match[2] });
    } else if (turns.length > 0 && line.trim()) {
      // A wrapped continuation of the previous turn, not a new one.
      turns[turns.length - 1].text += ` ${line.trim()}`;
    }
  });

  return turns;
}

export function buildQuoteIndex(conversation: string, source: QuoteSource): QuoteIndex {
  const turns = parseTurns(conversation);
  const labels: string[] = CUSTOMER_LABELS[source];
  const customerTurns = turns.filter((t) => labels.includes(t.speaker));
  const passages: string[] = [];
  turns.forEach((t, i) => {
    if (!labels.includes(t.speaker)) return;
    if (i > 0 && labels.includes(turns[i - 1].speaker)) passages[passages.length - 1] += ` ${t.text}`;
    else passages.push(t.text);
  });

  return {
    has_turns: turns.length > 0 && labels.length > 0,
    customer_text: normalizeQuote(customerTurns.map((t) => t.text).join(' \n ')),
    customer_passages: passages.map(normalizeQuote),
    all_text: normalizeQuote(conversation),
  };
}

/**
 * Why a quote cannot be trusted, or null if it can.
 *
 * Both failures were observed on the FIRST real call this ran against, which is the only
 * reason they are enforced rather than assumed away:
 *
 *   - The model attributed a pain point to "Ralph has the sheet, and Johnny needs to stay
 *     in the loop" - the AGENT's own sentence. Provenance said `voice_transcript`, which
 *     was true and worthless: the model had cited itself and the contract could not tell.
 *   - Nothing stops a model from inventing a quote outright, and a fabricated quote is
 *     worse than none, because it launders a guess into a sourced fact.
 *
 * Neither is a judgement call, so neither is left to the prompt. What this CANNOT catch is
 * a genuine customer quote that does not support the claim attached to it - the same call
 * produced "that would be a hobby" as evidence for who approves spending. That needs a
 * different mechanism, and pretending this one covers it would be the exact overclaiming
 * the contract exists to prevent.
 */
export function quoteViolation(quote: string, index: QuoteIndex): string | null {
  if (!normalizeQuote(quote)) return null;
  const needle = quoteNeedle(quote);
  // A quote that was only punctuation would otherwise match everything.
  if (!needle) return 'source_quote has no words in it';

  if (!index.all_text.includes(needle)) {
    return 'source_quote does not appear in the conversation';
  }

  if (index.has_turns && !index.customer_text.includes(needle)) {
    return 'source_quote is the agent speaking, not the customer';
  }

  return null;
}
